begin;
revoke insert, update, delete on public.files from authenticated;
grant usage on schema public, auth, storage to service_role;
grant select, insert, update, delete on public.files, public.projects, public.project_drafts to service_role;
grant select, update, delete on storage.objects to service_role;
grant execute on function auth.uid(), public.validate_submission(uuid,jsonb,boolean) to service_role;

-- Retire identities before async Storage deletion so finalization cannot revive them.
create table public.retired_project_assets (
 id uuid primary key,
 project_id uuid not null references public.projects(id) on delete cascade,
 path text not null unique
);
create index retired_project_assets_project_id_idx on public.retired_project_assets(project_id);
alter table public.retired_project_assets enable row level security;
create policy retired_assets_owner_read on public.retired_project_assets for select to authenticated using (
 exists(select 1 from public.projects p where p.id=project_id and p.owner_id=(select auth.uid()))
);
revoke all on public.retired_project_assets from public, anon, authenticated;
grant select on public.retired_project_assets to authenticated;
grant select, insert, update, delete on public.retired_project_assets to service_role;

-- Registered identity is immutable even to privileged callers; cleanup deletes rows.
create function public.prevent_file_metadata_update() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if row(new.id,new.project_id,new.name,new.storage_path,new.kind,new.size_bytes,new.mime_type,new.sha256,new.is_demo)
 is distinct from row(old.id,old.project_id,old.name,old.storage_path,old.kind,old.size_bytes,old.mime_type,old.sha256,old.is_demo)
 then raise exception 'Registered asset metadata is immutable' using errcode='23514'; end if;
 return new;
end;
$$;
revoke all on function public.prevent_file_metadata_update() from public, anon, authenticated;
create trigger files_immutable before update on public.files for each row execute function public.prevent_file_metadata_update();

-- Removing the row lock is necessary now that authenticated has SELECT only.
-- Registration, cleanup and Save serialize through the same parent project lock.
do $$
declare definition text;
begin
 definition := pg_get_functiondef('public.validate_submission(uuid,jsonb,boolean)'::regprocedure);
 if position(' for share;' in definition)=0 then raise exception 'Unexpected validation function definition'; end if;
 execute replace(definition,' for share;',';');
end;
$$;

drop policy child_read on public.files;
create policy child_read on public.files for select to anon, authenticated using (
 exists(select 1 from public.projects p where p.id=project_id and (p.owner_id=(select auth.uid()) or
 (p.status='published' and exists(select 1 from jsonb_array_elements(p.content_data->'assets') a
 where a->>'id'=files.id::text and a->>'path'=files.storage_path
 and a->'size'=to_jsonb(files.size_bytes) and a->>'mimeType'=files.mime_type
 and (a->>'sha256') is not distinct from files.sha256))))
);
drop policy project_assets_read on storage.objects;
create policy project_assets_read on storage.objects for select to anon, authenticated using (
 bucket_id='project-assets' and name ~ '^[^/]+/[^/]+/[^/]+(/[^/]+)*$' and name !~ '(^|/)\.{1,2}(/|$)'
 and exists(select 1 from public.projects p where p.id::text=split_part(name,'/',2) and p.owner_id::text=split_part(name,'/',1)
 and (p.owner_id=(select auth.uid()) or (p.status='published' and exists(select 1 from public.files f
 where f.project_id=p.id and f.storage_path=objects.name and exists(select 1 from jsonb_array_elements(p.content_data->'assets') a
 where a->>'id'=f.id::text and a->>'path'=f.storage_path and a->'size'=to_jsonb(f.size_bytes)
 and a->>'mimeType'=f.mime_type and (a->>'sha256') is not distinct from f.sha256)))))
);
-- Uploads are insert-only (fresh UUID, upsert=false). Even pending bytes must
-- remain immutable between finalizer byte validation and registration.
drop policy project_assets_insert on storage.objects;
create policy project_assets_insert on storage.objects for insert to authenticated with check (
 bucket_id='project-assets' and name ~ '^[^/]+/[^/]+/[^/]+(/[^/]+)*$' and name !~ '(^|/)\.{1,2}(/|$)'
 and exists(select 1 from public.projects p where p.id::text=split_part(name,'/',2) and p.owner_id::text=split_part(name,'/',1) and p.owner_id=(select auth.uid()))
 and not exists(select 1 from public.files f where f.storage_path=objects.name)
 and not exists(select 1 from public.retired_project_assets r where r.path=objects.name)
);
-- No replacement UPDATE/DELETE policies: authenticated is denied by RLS.
-- Only the trusted service-role cleanup may mutate/remove Storage objects.
drop policy project_assets_update on storage.objects;
drop policy project_assets_delete on storage.objects;

-- The trusted finalizer verifies actual bytes/hash after auth.getUser(bearer).
-- Its service client passes the verified user id; no browser may execute this RPC.
create function public.register_project_asset(p_owner_id uuid,p_project_id uuid,p_asset jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare k text; asset_id uuid; n bigint; obj jsonb; f public.files%rowtype;
begin
 perform 1 from public.projects where id=p_project_id and owner_id=p_owner_id for update;
 if not found then raise exception 'Owned project required' using errcode='42501'; end if;
 if p_asset is null or jsonb_typeof(p_asset)<>'object' or not p_asset ?& array['id','name','path','size','mimeType','kind','sha256']
 or p_asset - array['id','name','path','size','mimeType','kind','sha256'] <> '{}' then raise exception 'Invalid asset shape' using errcode='23514'; end if;
 foreach k in array array['id','name','path','mimeType','kind'] loop
 if jsonb_typeof(p_asset->k)<>'string' then raise exception 'Invalid asset string' using errcode='23514'; end if;
 end loop;
 if p_asset->>'id' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 or length(btrim(p_asset->>'name')) not between 1 and 255
 or length(p_asset->>'path') > 1024
 or left(p_asset->>'path',74) <> p_owner_id::text || '/' || p_project_id::text || '/'
 or p_asset->>'path' !~ '^[^/]+/[^/]+/[^/]+(/[^/]+)*$'
 or p_asset->>'path' ~ '(^|/)\.{1,2}(/|$)' or p_asset->>'path' ~ '[[:cntrl:]\\]'
 or p_asset->>'kind' not in ('image','firmware','model','document')
 or jsonb_typeof(p_asset->'size')<>'number'
 or jsonb_typeof(p_asset->'sha256') not in ('string','null')
 then raise exception 'Invalid asset identity/path/kind' using errcode='23514'; end if;
 asset_id := (p_asset->>'id')::uuid;
 if exists(select 1 from public.retired_project_assets r where r.id=asset_id or r.path=p_asset->>'path')
 then raise exception 'Asset id/path has been retired' using errcode='23514'; end if;
 if (p_asset->>'size')::numeric <> trunc((p_asset->>'size')::numeric)
 or (p_asset->>'size')::numeric < 0 or (p_asset->>'size')::numeric > (case when p_asset->>'kind'='firmware' then 16777216 else 52428800 end)
 then raise exception 'Invalid asset size' using errcode='23514'; end if;
 n := (p_asset->>'size')::bigint;
 if (p_asset->>'sha256' is not null and p_asset->>'sha256' !~ '^[0-9a-fA-F]{64}$')
 or (p_asset->>'kind'='firmware' and p_asset->>'sha256' is null)
 or not (case p_asset->>'kind'
 when 'image' then p_asset->>'mimeType' in ('image/jpeg','image/png','image/webp')
 when 'firmware' then p_asset->>'mimeType'='application/octet-stream'
 when 'model' then p_asset->>'mimeType' in ('model/stl','application/sla','model/3mf','application/vnd.ms-package.3dmanufacturing-3dmodel+xml','application/zip','application/x-zip-compressed','application/octet-stream')
 when 'document' then p_asset->>'mimeType' in ('application/pdf','application/zip','application/x-zip-compressed','application/octet-stream') else false end)
 then raise exception 'Invalid asset hash/MIME' using errcode='23514'; end if;
 select metadata into obj from storage.objects where bucket_id='project-assets' and name=p_asset->>'path' for update;
 if not found or jsonb_typeof(obj->'size') is distinct from 'number' or obj->'size' is distinct from p_asset->'size'
 or obj->>'mimetype' is distinct from p_asset->>'mimeType' then raise exception 'Storage metadata mismatch' using errcode='23514'; end if;
 select * into f from public.files where id=asset_id;
 if found then
 if f.project_id is distinct from p_project_id or f.name is distinct from p_asset->>'name'
 or f.storage_path is distinct from p_asset->>'path' or f.size_bytes is distinct from n
 or f.mime_type is distinct from p_asset->>'mimeType' or f.kind is distinct from p_asset->>'kind'
 or f.sha256 is distinct from p_asset->>'sha256' or f.is_demo or btrim(f.license)=''
 then raise exception 'Asset id already registered with different metadata' using errcode='23514'; end if;
 return p_asset;
 end if;
 if (select count(*) from public.files where project_id=p_project_id)>=100 then raise exception 'Project asset limit reached' using errcode='23514'; end if;
 insert into public.files(id,project_id,name,storage_path,size_bytes,mime_type,kind,sha256,license,is_demo)
 values(asset_id,p_project_id,p_asset->>'name',p_asset->>'path',n,p_asset->>'mimeType',p_asset->>'kind',p_asset->>'sha256','All rights reserved',false);
 return p_asset;
end;
$$;
revoke all on function public.register_project_asset(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.register_project_asset(uuid,uuid,jsonb) to service_role;

create function public.cleanup_project_assets(p_owner_id uuid,p_project_id uuid,p_asset_ids uuid[])
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
 perform 1 from public.projects where id=p_project_id and owner_id=p_owner_id for update;
 if not found then raise exception 'Owned project required' using errcode='42501'; end if;
 if p_asset_ids is null or cardinality(p_asset_ids)>100 then raise exception 'Invalid cleanup ids' using errcode='23514'; end if;
 with removed as (
 delete from public.files f where f.project_id=p_project_id and f.id=any(p_asset_ids)
 and not exists(select 1 from public.projects p cross join lateral jsonb_array_elements(p.content_data->'assets') a where p.id=p_project_id and a->>'id'=f.id::text)
 and not exists(select 1 from public.project_drafts d cross join lateral jsonb_array_elements(d.document->'assets') a where d.project_id=p_project_id and a->>'id'=f.id::text)
 returning f.id,f.storage_path
 ), retired as (
 insert into public.retired_project_assets(id,project_id,path)
 select id,p_project_id,storage_path from removed
 returning id,path
 ) select coalesce(jsonb_agg(jsonb_build_object('id',id,'path',path) order by id),'[]') into result from retired;
 return result;
end;
$$;
revoke all on function public.cleanup_project_assets(uuid,uuid,uuid[]) from public, anon, authenticated;
grant execute on function public.cleanup_project_assets(uuid,uuid,uuid[]) to service_role;
commit;
