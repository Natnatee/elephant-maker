begin;
-- Legacy snapshots are intentionally not rewritten. Missing tags mean category-as-tag.
create function public.normalize_submission_tags(d jsonb) returns jsonb
language plpgsql immutable security invoker set search_path='' as $$
declare t jsonb; name text; names text[] := '{}'; category text;
begin
 if jsonb_typeof(d) is distinct from 'object' then raise exception 'Invalid document' using errcode='23514'; end if;
 if d ? 'category' and jsonb_typeof(d->'category') is distinct from 'string' then raise exception 'Invalid category' using errcode='23514'; end if;
 category := coalesce(d->>'category','');
 if category not in ('','ยานยนต์','บ้านและสวน','งานพิมพ์ 3D','อิเล็กทรอนิกส์') then raise exception 'Invalid category' using errcode='23514'; end if;
 t := case when d ? 'tags' then d->'tags' when category<>'' then jsonb_build_array(category) else '[]'::jsonb end;
 if jsonb_typeof(t) is distinct from 'array' then raise exception 'Invalid tags' using errcode='23514'; end if;
 if jsonb_array_length(t)>100 then raise exception 'Too many tags' using errcode='23514'; end if;
 for name in select value #>> '{}' from jsonb_array_elements(t) loop
 if name is null or length(name) not between 1 and 100 or name<>btrim(name) or name ~ '[[:cntrl:]]' or name ~ U&'[\2028\2029]' or name=any(names) then raise exception 'Invalid/duplicate tag' using errcode='23514'; end if;
 names := array_append(names,name);
 end loop;
 if exists(select 1 from jsonb_array_elements(t) x where jsonb_typeof(x) is distinct from 'string') then raise exception 'Tag must be string' using errcode='23514'; end if;
 select x into name from unnest(array['ยานยนต์','บ้านและสวน','งานพิมพ์ 3D','อิเล็กทรอนิกส์']) x where x=any(names) limit 1;
 category := coalesce(name,nullif(category,''),case when cardinality(names)>0 then 'อิเล็กทรอนิกส์' else '' end);
 return d || jsonb_build_object('tags',t,'category',category);
end;
$$;
revoke all on function public.normalize_submission_tags(jsonb) from public,anon;
grant execute on function public.normalize_submission_tags(jsonb) to authenticated;

-- Keep the public RPC signature and all existing asset/highlight/video validation.
do $migration$
declare definition text; original text;
begin
 select replace(pg_get_functiondef('public.validate_submission(uuid,jsonb,boolean)'::regprocedure),chr(13),'') into original;
 definition := replace(original, E'begin\n', E'begin\n d := public.normalize_submission_tags(d);\n if deploy and jsonb_array_length(d->''tags'')=0 then raise exception ''Deploy requires tags'' using errcode=''23514''; end if;\n d := d - ''tags'';\n');
 if definition=original then raise exception 'Validation patch did not match'; end if;
 execute definition;
 select replace(pg_get_functiondef('public.save_project_submission(uuid,jsonb,boolean)'::regprocedure),chr(13),'') into original;
 definition := replace(original, ' perform public.validate_submission(p_project_id,p_document,p_deploy);', E' if not p_document ? ''tags'' then\n p_document := public.normalize_submission_tags(p_document);\n p_document := jsonb_set(p_document,''{tags}'',(select coalesce(jsonb_agg(distinct name),''[]''::jsonb) from (select value #>> ''{}'' as name from jsonb_array_elements(p_document->''tags'') union select t.name from public.project_tags pt join public.tags t on t.id=pt.tag_id where pt.project_id=p_project_id) legacy_tags));\n end if;\n p_document := public.normalize_submission_tags(p_document);\n perform public.validate_submission(p_project_id,p_document,p_deploy);');
 if definition=original then raise exception 'Save patch did not match'; end if;
 execute definition;
end $migration$;

insert into public.tags(name,slug) values
 ('ยานยนต์','automotive'),('บ้านและสวน','home-garden'),('งานพิมพ์ 3D','3d-printing'),('อิเล็กทรอนิกส์','electronics'),('smart-gauge','smart-gauge')
on conflict(name) do nothing;
insert into public.project_tags(project_id,tag_id)
select p.id,t.id from public.projects p join public.tags t on t.name=p.category
on conflict do nothing;

-- Trigger-only privilege elevation: owners cannot create arbitrary taxonomy via API.
-- Runs only after canonical document validation, and Save never changes published links.
create function public.sync_submission_tags() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.content_data='{}' or not new.content_data ? 'tags' then return new; end if;
 insert into public.tags(name,slug)
 select name,'tag-' || md5(name) from jsonb_array_elements_text(new.content_data->'tags') name
 on conflict(name) do nothing;
 delete from public.project_tags where project_id=new.id;
 insert into public.project_tags(project_id,tag_id)
 select new.id,t.id from public.tags t where t.name in (select jsonb_array_elements_text(new.content_data->'tags'));
 return new;
end;
$$;
revoke all on function public.sync_submission_tags() from public,anon,authenticated;
create trigger projects_sync_tags after insert or update of content_data on public.projects
for each row execute function public.sync_submission_tags();
commit;
