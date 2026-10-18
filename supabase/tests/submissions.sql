-- Disposable local database only. Storage fixtures are rows, not Storage API uploads.
begin;
create or replace function pg_temp.assert_true(ok boolean, message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %', message; end if; end;
$$;
create or replace function pg_temp.reject(statement text) returns void language plpgsql as $$
begin
 begin execute statement;
 exception when check_violation or insufficient_privilege then return;
 end;
 raise exception 'Expected rejection: %',statement;
end;
$$;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
insert into public.projects(id,slug,title,category,owner_id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','submission-test','Skeleton','อิเล็กทรอนิกส์','11111111-1111-4111-8111-111111111111'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','submission-other','Other','อิเล็กทรอนิกส์','22222222-2222-4222-8222-222222222222');
insert into public.files(id,project_id,name,kind,storage_path,mime_type,size_bytes) values
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cover.png','image','11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cover.png','image/png',10),
 ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','staged.png','image','11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/staged.png','image/png',20);
insert into storage.objects(bucket_id,name,metadata) select 'project-assets',storage_path,jsonb_build_object('size',size_bytes,'mimetype',mime_type) from public.files;
create temporary table fixture(d jsonb);
insert into fixture select jsonb_build_object('version',1,'id',p.id,'title','Published title','summary','Summary','category',p.category,'coverId','cccccccc-cccc-4ccc-8ccc-cccccccccccc','galleryIds','[]'::jsonb,'firmwareId',null,'boardId','','modelIds','[]'::jsonb,'assets',(select jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'path',f.storage_path,'size',f.size_bytes,'mimeType',f.mime_type,'kind',f.kind,'sha256',f.sha256)) from public.files f where f.id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'),'materials','[{"id":"m1","name":"Board","quantity":2,"price":100,"url":"https://example.test/board"}]'::jsonb,'blocks','[]'::jsonb,'contacts','[{"id":"c1","channel":"email","value":"maker@example.test"}]'::jsonb) from public.projects p where p.slug='submission-test';
grant select on fixture to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select pg_temp.assert_true(has_function_privilege(current_user,'public.save_project_submission(uuid,jsonb,boolean)','EXECUTE'), 'authenticated has SAVE RPC permission');
select pg_temp.assert_true(has_function_privilege(current_user,'public.validate_submission(uuid,jsonb,boolean)','EXECUTE'), 'invoker RPC can execute validation helper');
select pg_temp.assert_true(not has_function_privilege(current_user,'public.validate_project()','EXECUTE') and not has_function_privilege(current_user,'public.validate_deployed_submission()','EXECUTE'), 'publication trigger helpers are not callable by authenticated');
select public.save_project_submission('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',d) from fixture;
-- CHECK constraints must also protect direct owner table writes, not just RPC calls.
select pg_temp.reject($q$update public.project_drafts set document='[]' where project_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$q$);
select pg_temp.reject($q$update public.project_drafts set document=jsonb_build_object('text',repeat('x',1048576)) where project_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$q$);
select pg_temp.reject($q$insert into public.project_drafts(project_id,document) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','false') on conflict(project_id) do update set document=excluded.document$q$);
select pg_temp.assert_true((select count(*)=1 from public.project_drafts),'owner reads draft');
select pg_temp.assert_true((select status='draft' and content_data='{}' from public.projects where slug='submission-test'),'save does not deploy');
select public.save_project_submission('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',d,true) from fixture;
select pg_temp.assert_true((select status='published' and readiness='showcase' and title='Published title' and contacts->>'email'='maker@example.test' from public.projects where slug='submission-test'),'canonical deploy');
select pg_temp.assert_true((select quantity=2 and estimated_cost=100 and url='https://example.test/board' from public.materials),'material mapping');
select pg_temp.reject(format('select public.save_project_submission(%L,%L::jsonb,true)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(d,'{assets,0,size}','99'))) from fixture;
select pg_temp.reject(format('select public.save_project_submission(%L,%L::jsonb,true)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(d,'{id}','"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"'))) from fixture;
select pg_temp.reject(format('select public.save_project_submission(%L,%L::jsonb,true)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(d,'{materials,0,url}','"javascript:bad"'))) from fixture;
select pg_temp.reject(format('select public.save_project_submission(%L,%L::jsonb,true)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(d,'{contacts}',(d->'contacts')||(d->'contacts')))) from fixture;
select pg_temp.reject(format('select public.save_project_submission(%L,%L::jsonb,true)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(d,'{galleryIds}','["dddddddd-dddd-4ddd-8ddd-dddddddddddd"]'))) from fixture;
select pg_temp.reject(format('select public.save_project_submission(%L,%L::jsonb,true)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(d,'{firmwareId}',d->'coverId'))) from fixture;
select pg_temp.reject(format('select public.save_project_submission(%L,%L::jsonb,true)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(d,'{title}',to_jsonb(repeat('x',201))))) from fixture;
select pg_temp.reject(format('select public.save_project_submission(%L,%L::jsonb,true)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(d,'{blocks}','[{"id":"b","type":"image","assetId":"missing"}]'))) from fixture;
-- Existing metadata without its real object cannot be submitted.
reset role;
delete from storage.objects where name like '%/cover.png';
set local role authenticated;
select pg_temp.reject(format('select public.save_project_submission(%L,%L::jsonb,true)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',d)) from fixture;
reset role;
insert into storage.objects(bucket_id,name,metadata) select 'project-assets',storage_path,jsonb_build_object('size',size_bytes,'mimetype',mime_type) from public.files where name='cover.png';
set local role authenticated;
-- A valid foreign project document still cannot borrow another project's file.
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select pg_temp.reject(format('select public.save_project_submission(%L,%L::jsonb)','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',jsonb_set(d,'{id}','"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"'))) from fixture;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select pg_temp.assert_true((select document=(select d from fixture) from public.project_drafts),'failed deploy leaves draft unchanged');
select pg_temp.assert_true((select content_data=(select d from fixture) from public.projects where slug='submission-test'),'failed deploy leaves live unchanged');
-- Re-deploy retains the original publication timestamp, not the client value.
update public.projects set published_at='2020-01-01T00:00:00Z' where slug='submission-test';
select public.save_project_submission('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',d,true) from fixture;
select pg_temp.assert_true((select published_at='2020-01-01T00:00:00Z' from public.projects where slug='submission-test'),'redeploy preserves published_at');
select pg_temp.assert_true((select quantity=2 and estimated_cost=100 from public.materials),'rejected deployments leave materials intact');
-- Save new metadata under an already published project, without exposing it.
select public.save_project_submission('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(jsonb_set(d,'{title}','"Unsaved live title"'),'{assets}',(d->'assets')||(select jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'path',f.storage_path,'size',f.size_bytes,'mimeType',f.mime_type,'kind',f.kind,'sha256',f.sha256)) from public.files f where f.id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'))) from fixture;
select pg_temp.assert_true((select title='Published title' and status='published' from public.projects where slug='submission-test'),'draft save preserves live publication');
select pg_temp.assert_true((select count(*)=2 from public.files),'owner reads staged files');
select pg_temp.assert_true((select count(*)=2 from storage.objects),'owner reads staged objects');
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select pg_temp.assert_true((select count(*)=0 from public.project_drafts),'different owner cannot read drafts');
select pg_temp.reject(format('select public.save_project_submission(%L,%L::jsonb)','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',d)) from fixture;
select pg_temp.assert_true((select count(*)=1 from public.files),'nonowner staged metadata hidden');
select pg_temp.assert_true((select count(*)=1 from storage.objects),'nonowner staged object hidden');
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
select pg_temp.reject('select * from public.project_drafts');
select pg_temp.reject('select public.save_project_submission(null,null)');
select pg_temp.assert_true(not has_function_privilege(current_user,'public.validate_submission(uuid,jsonb,boolean)','EXECUTE'), 'anon has no validation helper permission');
select pg_temp.reject('select public.validate_submission(null,null,false)');
select pg_temp.assert_true((select count(*)=1 from public.files),'anon only deployed metadata');
select pg_temp.assert_true((select count(*)=1 from storage.objects),'anon only deployed object');
reset role;
rollback;
