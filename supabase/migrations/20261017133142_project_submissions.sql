begin;
alter table public.projects add column content_data jsonb not null default '{}'::jsonb;
alter table public.materials add column url text check (url is null or url = '' or (length(url) <= 4096 and url ~ '^https?://[^[:space:]]+$'));
alter table public.files alter column license set default 'All rights reserved';
alter table public.projects drop constraint projects_contacts_check;
alter table public.projects add constraint projects_contacts_check check (
 jsonb_typeof(contacts) = 'object' and octet_length(contacts::text) <= 4096
 and contacts - array['line','email','facebook','phone','github'] = '{}'
 and jsonb_path_query_array(contacts, '$.* ? (@.type() != "string")') = '[]'
);
create table public.project_drafts (
 project_id uuid primary key references public.projects(id) on delete cascade,
 document jsonb not null constraint project_drafts_document_check check (
  jsonb_typeof(document) = 'object' and octet_length(document::text) <= 1048576
 ),
 updated_at timestamptz not null default now()
);
alter table public.project_drafts enable row level security;
create policy drafts_owner on public.project_drafts to authenticated
 using (exists(select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())))
 with check (exists(select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())));
create trigger drafts_updated before update on public.project_drafts for each row execute function public.touch_updated_at();
revoke all on public.project_drafts from public, anon, authenticated;
grant select, insert, update, delete on public.project_drafts to authenticated;
grant insert(content_data), update(content_data) on public.projects to authenticated;

-- Invoker validation also guards direct writes of deployed documents.
create function public.validate_submission(p_project_id uuid, d jsonb, deploy boolean)
returns void language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare a jsonb; x jsonb; k text; ids text[] := '{}'; channels text[] := '{}'; local_ids text[]; f public.files%rowtype; c jsonb := '{}';
begin
 if d is null or jsonb_typeof(d) <> 'object' or octet_length(d::text) > 1048576
 or not d ?& array['version','id','title','category','summary','coverId','galleryIds','firmwareId','boardId','modelIds','assets','materials','blocks','contacts']
 or d - array['version','id','title','category','summary','coverId','galleryIds','firmwareId','boardId','modelIds','assets','materials','blocks','contacts'] <> '{}'
 or d->'version' <> '1' or d->>'id' <> p_project_id::text then
 raise exception 'Invalid submission shape/version/id/size' using errcode = '23514'; end if;
 foreach k in array array['id','title','summary','category','boardId'] loop
 if jsonb_typeof(d->k) <> 'string' then raise exception 'Expected string: %',k using errcode='23514'; end if;
 end loop;
 if length(d->>'title') > 200 or length(d->>'summary') > 5000
 or d->>'category' not in ('','ยานยนต์','บ้านและสวน','งานพิมพ์ 3D','อิเล็กทรอนิกส์')
 or d->>'boardId' not in ('','esp32-c3-supermini') then raise exception 'Invalid submission fields' using errcode='23514'; end if;
 foreach k in array array['assets','materials','blocks','contacts','galleryIds','modelIds'] loop
 if jsonb_typeof(d->k) <> 'array' then raise exception 'Expected array: %',k using errcode='23514'; end if;
 if jsonb_array_length(d->k) > 100 then raise exception 'Too many entries: %',k using errcode='23514'; end if;
 end loop;
 for a in select value from jsonb_array_elements(d->'assets') loop
 if jsonb_typeof(a) <> 'object' or not a ?& array['id','name','path','size','mimeType','kind','sha256']
 or a - array['id','name','path','size','mimeType','kind','sha256'] <> '{}' then raise exception 'Invalid asset shape' using errcode='23514'; end if;
 foreach k in array array['id','name','path','mimeType','kind'] loop
 if jsonb_typeof(a->k) <> 'string' then raise exception 'Invalid asset string' using errcode='23514'; end if;
 end loop;
 if a->>'id' = any(ids) or a->>'kind' not in ('image','firmware','model','document') or jsonb_typeof(a->'size') <> 'number'
 or jsonb_typeof(a->'sha256') not in ('null','string') then raise exception 'Invalid asset' using errcode='23514'; end if;
 ids := array_append(ids,a->>'id');
 select * into f from public.files where id::text = a->>'id' and project_id = p_project_id for share;
 if not found or f.name is distinct from a->>'name' or f.storage_path is distinct from a->>'path'
 or to_jsonb(f.size_bytes) is distinct from a->'size' or f.mime_type is distinct from a->>'mimeType'
 or f.kind is distinct from a->>'kind' or f.sha256 is distinct from a->>'sha256'
 or not exists(select 1 from storage.objects o where o.bucket_id='project-assets' and o.name=f.storage_path)
 then raise exception 'Asset metadata/object mismatch' using errcode='23514'; end if;
 end loop;
 foreach k in array array['coverId','firmwareId'] loop
 if jsonb_typeof(d->k) not in ('null','string') or (d->k <> 'null' and not exists(
 select 1 from jsonb_array_elements(d->'assets') a where a->>'id'=d->>k and a->>'kind'=case k when 'coverId' then 'image' else 'firmware' end))
 then raise exception 'Invalid asset reference: %',k using errcode='23514'; end if;
 end loop;
 foreach k in array array['galleryIds','modelIds'] loop
 local_ids := '{}';
 for x in select value from jsonb_array_elements(d->k) loop
 if jsonb_typeof(x) <> 'string' or x #>> '{}' = any(local_ids) or not exists(select 1 from jsonb_array_elements(d->'assets') a where a->'id'=x and a->>'kind'=case k when 'galleryIds' then 'image' else 'model' end) then raise exception 'Invalid gallery/model reference' using errcode='23514'; end if;
 local_ids := array_append(local_ids,x #>> '{}');
 end loop;
 end loop;
 if d->'firmwareId' <> 'null' and (d->>'boardId' <> 'esp32-c3-supermini' or not exists(select 1 from jsonb_array_elements(d->'assets') a where a->>'id'=d->>'firmwareId' and a->>'sha256' ~ '^[0-9a-fA-F]{64}$')) then raise exception 'Firmware requires board and sha256' using errcode='23514'; end if;
 foreach k in array array['materials','blocks','contacts'] loop
 local_ids := '{}';
 for x in select value from jsonb_array_elements(d->k) loop
 if jsonb_typeof(x) <> 'object' or jsonb_typeof(x->'id') is distinct from 'string' or length(x->>'id') not between 1 and 200 or x->>'id'=any(local_ids) then raise exception 'Invalid/duplicate entry id' using errcode='23514'; end if;
 local_ids := array_append(local_ids,x->>'id');
 if k='materials' then
 if not x ?& array['name','quantity','price','url'] or x - array['id','name','quantity','price','url'] <> '{}'
 or jsonb_typeof(x->'name') <> 'string' or length(btrim(x->>'name')) not between 1 and 200
 or jsonb_typeof(x->'quantity') <> 'number' or jsonb_typeof(x->'price') <> 'number'
 or jsonb_typeof(x->'url') <> 'string' then raise exception 'Invalid material shape' using errcode='23514'; end if;
 if (x->>'quantity')::numeric < 0 or (x->>'price')::numeric < 0 or length(x->>'url') > 4096 or (x->>'url' <> '' and x->>'url' !~ '^https?://[^[:space:]]+$') then raise exception 'Invalid material values' using errcode='23514'; end if;
 elsif k='contacts' then
 if not x ?& array['channel','value'] or x - array['id','channel','value'] <> '{}' or jsonb_typeof(x->'channel') <> 'string' or jsonb_typeof(x->'value') <> 'string' or x->>'channel' not in ('line','email','facebook','phone','github') or x->>'channel'=any(channels) or length(x->>'value') > 4096 then raise exception 'Invalid/duplicate contact channel' using errcode='23514'; end if;
 channels := array_append(channels,x->>'channel'); c := c || jsonb_build_object(x->>'channel',x->>'value');
 else
 if x->>'type'='text' then
 if not x ?& array['type','text'] or x - array['id','type','text'] <> '{}' or jsonb_typeof(x->'text') <> 'string' then raise exception 'Invalid text block' using errcode='23514'; end if;
 elsif x->>'type' in ('image','file') then
 if not x ?& array['type','assetId'] or x - array['id','type','assetId'] <> '{}' or jsonb_typeof(x->'assetId') <> 'string' or not exists(select 1 from jsonb_array_elements(d->'assets') a where a->>'id'=x->>'assetId' and (x->>'type'='file' or a->>'kind'='image')) then raise exception 'Invalid attachment block' using errcode='23514'; end if;
 else raise exception 'Invalid block type' using errcode='23514'; end if;
 end if;
 end loop;
 end loop;
 if octet_length(c::text) > 4096 then raise exception 'Contacts too large' using errcode='23514'; end if;
 if deploy and (btrim(d->>'title')='' or btrim(d->>'summary')='' or d->>'category'='' or d->'coverId'='null') then raise exception 'Deploy requires title, summary, category, image cover' using errcode='23514'; end if;
end;
$$;
revoke all on function public.validate_submission(uuid,jsonb,boolean) from public, anon;
grant execute on function public.validate_submission(uuid,jsonb,boolean) to authenticated;

-- Keep the legacy publication checks, and layer strict validation on new documents.
create function public.validate_deployed_submission() returns trigger language plpgsql security invoker set search_path='' as $$
declare c jsonb; cover_path text;
begin
 if tg_op='UPDATE' and old.content_data <> '{}' and new.content_data='{}' then raise exception 'Cannot clear deployed content' using errcode='23514'; end if;
 if new.content_data <> '{}' then
 if new.status <> 'published' then raise exception 'Content data is deployed only' using errcode='23514'; end if;
 perform public.validate_submission(new.id,new.content_data,true);
 select coalesce(jsonb_object_agg(x->>'channel',x->>'value'),'{}') into c from jsonb_array_elements(new.content_data->'contacts') x;
 select a->>'path' into cover_path from jsonb_array_elements(new.content_data->'assets') a where a->>'id'=new.content_data->>'coverId';
 if new.title is distinct from new.content_data->>'title' or new.summary is distinct from new.content_data->>'summary' or new.category is distinct from new.content_data->>'category' or new.cover is distinct from cover_path or new.contacts is distinct from c then raise exception 'Canonical fields must match deployed document' using errcode='23514'; end if;
 end if;
 return new;
end;
$$;
revoke all on function public.validate_deployed_submission() from public, anon, authenticated;
create trigger projects_submission_validate before insert or update on public.projects for each row execute function public.validate_deployed_submission();

create function public.save_project_submission(p_project_id uuid,p_document jsonb,p_deploy boolean default false)
returns void language plpgsql security invoker set search_path='' as $$
declare c jsonb; cover_path text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 perform 1 from public.projects where id=p_project_id and owner_id=auth.uid() for update;
 if not found then raise exception 'Owned project skeleton required' using errcode='42501'; end if;
 if p_deploy is null then raise exception 'Deploy flag required' using errcode='23514'; end if;
 perform public.validate_submission(p_project_id,p_document,p_deploy);
 insert into public.project_drafts(project_id,document) values(p_project_id,p_document)
 on conflict(project_id) do update set document=excluded.document;
 if p_deploy then
 select coalesce(jsonb_object_agg(x->>'channel',x->>'value'),'{}') into c from jsonb_array_elements(p_document->'contacts') x;
 select a->>'path' into cover_path from jsonb_array_elements(p_document->'assets') a where a->>'id'=p_document->>'coverId';
 update public.projects set title=p_document->>'title',summary=p_document->>'summary',category=p_document->>'category',cover=cover_path,contacts=c,content_data=p_document,readiness='showcase',status='published',published_at=coalesce(published_at,now()) where id=p_project_id;
 delete from public.materials where project_id=p_project_id;
 insert into public.materials(project_id,name,quantity,estimated_cost,url)
 select p_project_id,x->>'name',(x->>'quantity')::numeric,(x->>'price')::numeric,x->>'url' from jsonb_array_elements(p_document->'materials') x;
 end if;
end;
$$;
revoke all on function public.save_project_submission(uuid,jsonb,boolean) from public, anon, authenticated;
grant execute on function public.save_project_submission(uuid,jsonb,boolean) to authenticated;

drop policy child_read on public.files;
create policy child_read on public.files for select to anon, authenticated using (
 exists(select 1 from public.projects p where p.id=project_id and (p.owner_id=(select auth.uid()) or
 (p.status='published' and exists(select 1 from jsonb_array_elements(p.content_data->'assets') a where a->>'id'=files.id::text))))
);
drop policy project_assets_read on storage.objects;
create policy project_assets_read on storage.objects for select to anon, authenticated using (
 bucket_id='project-assets' and name ~ '^[^/]+/[^/]+/[^/]+(/[^/]+)*$' and name !~ '(^|/)\.{1,2}(/|$)'
 and exists(select 1 from public.projects p where p.id::text=split_part(name,'/',2) and p.owner_id::text=split_part(name,'/',1)
 and (p.owner_id=(select auth.uid()) or (p.status='published' and exists(select 1 from public.files f
 where f.project_id=p.id and f.storage_path=objects.name and exists(select 1 from jsonb_array_elements(p.content_data->'assets') a where a->>'id'=f.id::text)))))
);
update storage.buckets set allowed_mime_types=array['image/jpeg','image/png','image/webp','application/octet-stream','model/stl','application/sla','model/3mf','application/vnd.ms-package.3dmanufacturing-3dmodel+xml','application/zip','application/x-zip-compressed','application/pdf'] where id='project-assets';
commit;
