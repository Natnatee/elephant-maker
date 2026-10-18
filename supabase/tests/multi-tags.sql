-- Disposable local database only. Never run these fixtures on remote.
begin;
create function pg_temp.tags_assert(ok boolean, message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %',message; end if; end;
$$;
create function pg_temp.tags_reject(statement text) returns void language plpgsql as $$
begin
 begin execute statement; exception when check_violation or insufficient_privilege then return; end;
 raise exception 'Expected rejection: %',statement;
end;
$$;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
insert into public.projects(id,slug,title,category,owner_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','tags-test','','ยานยนต์','11111111-1111-4111-8111-111111111111');
insert into public.files(id,project_id,name,kind,storage_path,mime_type,size_bytes) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cover.png','image','11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cover.png','image/png',10);
insert into storage.objects(bucket_id,name,metadata) select 'project-assets',storage_path,jsonb_build_object('size',size_bytes,'mimetype',mime_type) from public.files;
create temporary table tag_fixture(d jsonb);
insert into tag_fixture select jsonb_build_object('version',1,'id',p.id,'title','Tags','summary','Summary','highlight','Highlight','category',p.category,'tags','["ยานยนต์","smart-gauge"]'::jsonb,'coverId','cccccccc-cccc-4ccc-8ccc-cccccccccccc','galleryIds','[]'::jsonb,'firmwareId',null,'boardId','','modelIds','[]'::jsonb,'assets',(select jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'path',f.storage_path,'size',f.size_bytes,'mimeType',f.mime_type,'kind',f.kind,'sha256',f.sha256)) from public.files f),'materials','[]'::jsonb,'blocks','[]'::jsonb,'contacts','[]'::jsonb) from public.projects p;
grant select on tag_fixture to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select pg_temp.tags_assert(not has_function_privilege(current_user,'public.sync_submission_tags()','execute'),'sync is trigger-only');
select public.save_project_submission('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',d,false) from tag_fixture;
select pg_temp.tags_assert((select document->'tags'='["ยานยนต์","smart-gauge"]' from public.project_drafts),'draft roundtrip');
select pg_temp.tags_assert((select count(*)=0 from public.project_tags),'Save leaves live tags alone');
select public.save_project_submission('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',d,true) from tag_fixture;
select pg_temp.tags_assert((select count(*)=2 from public.project_tags),'Deploy persists multiple links');
select public.save_project_submission('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(d,'{tags}','[]'),false) from tag_fixture;
select pg_temp.tags_assert((select count(*)=2 from public.project_tags),'empty draft leaves public tags alone');
select pg_temp.tags_reject(format('select public.save_project_submission(%L,%L::jsonb,true)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(d,'{tags}','[]'))) from tag_fixture;
select pg_temp.tags_reject(format('select public.save_project_submission(%L,%L::jsonb,false)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(d,'{tags}','["smart-gauge","smart-gauge"]'))) from tag_fixture;
select pg_temp.tags_reject(format('select public.save_project_submission(%L,%L::jsonb,false)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(d,'{tags}','[null]'))) from tag_fixture;
select pg_temp.tags_reject(format('select public.save_project_submission(%L,%L::jsonb,false)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(d,'{tags}','[123]'))) from tag_fixture;
select pg_temp.tags_reject(format('select public.save_project_submission(%L,%L::jsonb,false)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(d,'{tags}','null'))) from tag_fixture;
-- Old clients use the exact same signature and must not discard existing tags.
select public.save_project_submission('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',d-'tags',true) from tag_fixture;
select pg_temp.tags_assert((select count(*)=2 from public.project_tags),'legacy Deploy preserves current links');
select public.save_project_submission('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(d,'{tags}','["smart-gauge"]'),true) from tag_fixture;
select pg_temp.tags_assert((select count(*)=1 from public.project_tags),'explicit tags replace old selection');
select pg_temp.tags_assert((select content_data->'tags'='["smart-gauge"]' from public.projects),'smart-gauge-only deployment');
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select pg_temp.tags_reject(format('select public.save_project_submission(%L,%L::jsonb,false)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',d)) from tag_fixture;
reset role;
set local role anon;
select pg_temp.tags_assert((select count(*)=1 from public.project_tags),'anon sees deployed tags only');
select pg_temp.tags_assert(not has_function_privilege(current_user,'public.normalize_submission_tags(jsonb)','execute'),'anon cannot normalize via RPC');
reset role;
rollback;
