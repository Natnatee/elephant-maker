-- Local disposable SQL fixtures only, no Storage API or service key.
begin;
create function pg_temp.harden_assert(ok boolean, message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %',message; end if; end;
$$;
create function pg_temp.harden_reject(statement text) returns void language plpgsql as $$
begin
 begin execute statement; exception when check_violation or insufficient_privilege then return; end;
 raise exception 'Expected rejection: %',statement;
end;
$$;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
insert into public.projects(id,slug,title,category,owner_id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','hardening','Skeleton','อิเล็กทรอนิกส์','11111111-1111-4111-8111-111111111111'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','hardening-other','Other','อิเล็กทรอนิกส์','22222222-2222-4222-8222-222222222222');
create temporary table hard_assets(n integer, asset jsonb);
insert into hard_assets select n,jsonb_build_object('id',('cccccccc-cccc-4ccc-8ccc-'||lpad(n::text,12,'0'))::uuid,'name',n||'.png','path','11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/'||n||'.png','size',10,'mimeType','image/png','kind','image','sha256',repeat('a',64)) from generate_series(1,101) n;
insert into storage.objects(bucket_id,name,metadata) select 'project-assets',asset->>'path','{"size":10,"mimetype":"image/png"}' from hard_assets;
grant select on hard_assets to service_role, authenticated;
set local role service_role;
select pg_temp.harden_assert(public.register_project_asset('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',asset)=asset,'register returns SubmissionAsset') from hard_assets where n<=4;
select pg_temp.harden_assert(public.register_project_asset('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',asset)=asset,'idempotent registration') from hard_assets where n=1;
select pg_temp.harden_reject(format('select public.register_project_asset(%L,%L,%L::jsonb)','22222222-2222-4222-8222-222222222222','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',asset)) from hard_assets where n=1;
select pg_temp.harden_reject(format('select public.register_project_asset(%L,%L,%L::jsonb)','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(asset,'{name}','"changed.png"'))) from hard_assets where n=1;
select pg_temp.harden_reject(format('select public.register_project_asset(%L,%L,%L::jsonb)','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(asset,'{size}','11'))) from hard_assets where n=5;
select pg_temp.harden_reject(format('select public.register_project_asset(%L,%L,%L::jsonb)','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(asset,'{mimeType}','"image/jpeg"'))) from hard_assets where n=5;
select pg_temp.harden_reject(format('select public.register_project_asset(%L,%L,%L::jsonb)','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(asset,'{path}','"22222222-2222-4222-8222-222222222222/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/5.png"'))) from hard_assets where n=5;
select pg_temp.harden_assert((select count(*)=4 and bool_and(license='All rights reserved' and not is_demo) from public.files),'failed registration is atomic and safe defaults applied');
select pg_temp.harden_reject(format('select public.register_project_asset(%L,%L,%L::jsonb)','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(asset,'{id}','"not-a-uuid"'))) from hard_assets where n=5;
select pg_temp.harden_reject(format('select public.register_project_asset(%L,%L,%L::jsonb)','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(asset,'{size}','52428801'))) from hard_assets where n=5;
select pg_temp.harden_reject(format('select public.register_project_asset(%L,%L,%L::jsonb)','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(asset,'{path}','"11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/missing.png"'))) from hard_assets where n=5;
select pg_temp.harden_reject('update public.files set name=''changed.png''');
select pg_temp.harden_reject('update public.files set project_id=''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb''');
select pg_temp.harden_reject('update public.files set storage_path=storage_path||''new''');
select pg_temp.harden_reject('update public.files set sha256=repeat(''b'',64)');
select pg_temp.harden_reject('update public.files set size_bytes=11');
select pg_temp.harden_reject('update public.files set mime_type=''image/webp''');
select pg_temp.harden_reject('update public.files set kind=''document''');
select pg_temp.harden_reject('update public.files set id=gen_random_uuid()');
update public.files set license='MIT';
select pg_temp.harden_assert((select count(*)=4 and bool_and(not is_demo and license='MIT') from public.files),'admin can change only license');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select pg_temp.harden_reject('insert into public.files(project_id,name,kind) values (''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'',''bad'',''image'')');
select pg_temp.harden_reject('update public.files set license=''Other''');
select pg_temp.harden_reject('delete from public.files');
select pg_temp.harden_reject('select public.register_project_asset(null,null,null)');
select pg_temp.harden_reject('select public.cleanup_project_assets(null,null,null)');
do $$ declare n integer; begin
 update storage.objects set metadata='{"size":11}' where name like '%/1.png'; get diagnostics n=row_count;
 perform pg_temp.harden_assert(n=0,'owner cannot overwrite registered object');
 delete from storage.objects where name like '%/1.png'; get diagnostics n=row_count;
 perform pg_temp.harden_assert(n=0,'owner cannot delete registered object');
end $$;
-- Pending uploads are immutable too: closes validation/registration TOCTOU.
do $$ declare n integer; begin
 update storage.objects set metadata='{"size":11}' where name like '%/5.png'; get diagnostics n=row_count;
 perform pg_temp.harden_assert(n=0,'owner cannot overwrite unregistered object');
 delete from storage.objects where name like '%/5.png'; get diagnostics n=row_count;
 perform pg_temp.harden_assert(n=0,'owner cannot delete unregistered object');
end $$;
-- SQL-side equivalent of a new-path, upsert=false upload remains permitted.
insert into storage.objects(bucket_id,name,metadata) values ('project-assets','11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.png','{"size":10,"mimetype":"image/png"}');
select pg_temp.harden_assert(exists(select 1 from storage.objects where name like '%/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.png'),'owner fresh UUID upload INSERT allowed');
reset role;
set local role service_role;
delete from storage.objects where name like '%/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.png';
select pg_temp.harden_assert(not exists(select 1 from storage.objects where name like '%/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.png'),'service role can clean pending Storage objects');
reset role;
set local role authenticated;
-- Persist cleanup candidates before Save. Failed Save must not lose the queue.
insert into public.project_asset_cleanup_queue(project_id,file_id)
 select 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',(asset->>'id')::uuid from hard_assets where n<=3;
select pg_temp.harden_reject('select public.save_project_submission(''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'',null)');
select pg_temp.harden_assert((select count(*)=3 and bool_and(created_at is not null) from public.project_asset_cleanup_queue),'owner queue persists after failed Save');
select pg_temp.harden_reject('update public.project_asset_cleanup_queue set created_at=now()');
select pg_temp.harden_reject('delete from public.project_asset_cleanup_queue');
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select pg_temp.harden_assert((select count(*)=0 from public.project_asset_cleanup_queue),'crossowner queue hidden');
select pg_temp.harden_reject($q$insert into public.project_asset_cleanup_queue(project_id,file_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-000000000004')$q$);
do $$ begin
 begin
 insert into public.project_asset_cleanup_queue(project_id,file_id) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','cccccccc-cccc-4ccc-8ccc-000000000004');
 exception when foreign_key_violation then return;
 end;
 raise exception 'Composite FK must reject a foreign project file';
end $$;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
-- Publish 1, then save 2 as a draft-only reference; 3 and 4 remain pending.
select public.save_project_submission('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_build_object('version',1,'id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','title','Live','summary','Summary','category','อิเล็กทรอนิกส์','coverId',(select asset->>'id' from hard_assets where n=1),'galleryIds','[]'::jsonb,'firmwareId',null,'boardId','','modelIds','[]'::jsonb,'assets',(select jsonb_agg(asset) from hard_assets where n=1),'materials','[]'::jsonb,'blocks','[]'::jsonb,'contacts','[]'::jsonb),true);
select public.save_project_submission('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(jsonb_set(document,'{coverId}','null'),'{assets}',(select jsonb_agg(asset) from hard_assets where n=2))) from public.project_drafts;
reset role;
set local role service_role;
select pg_temp.harden_assert(public.cleanup_project_assets('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',(select array_agg((asset->>'id')::uuid) from hard_assets where n<=3))=(select jsonb_build_array(jsonb_build_object('id',asset->>'id','path',asset->>'path')) from hard_assets where n=3),'cleanup skips live and draft and returns only requested pending asset');
select pg_temp.harden_assert((select count(*)=3 from public.files),'unrequested pending asset retained');
select pg_temp.harden_assert((select count(*)=2 from public.project_asset_cleanup_queue) and not exists(select 1 from public.project_asset_cleanup_queue where file_id='cccccccc-cccc-4ccc-8ccc-000000000003'),'metadata deletion cascades only removed queue item; live/draft candidates persist');
select pg_temp.harden_assert(exists(select 1 from public.retired_project_assets where id='cccccccc-cccc-4ccc-8ccc-000000000003' and storage_removed_at is null),'retired pending physical deletion discoverable for durable retry');
-- Cleanup commits metadata retirement before Edge's asynchronous physical removal.
-- The original object is still present here, so failure must be retirement, not absence.
select pg_temp.harden_assert(exists(select 1 from storage.objects where name like '%/3.png'),'retired object still awaits physical deletion');
select pg_temp.harden_assert((select count(*)=1 from public.retired_project_assets),'only removed asset retired');
select pg_temp.harden_assert(not exists(select 1 from public.retired_project_assets where id in (select (asset->>'id')::uuid from hard_assets where n in (1,2,4))),'live/draft/unrequested identities never retired');
select pg_temp.harden_reject(format('select public.register_project_asset(%L,%L,%L::jsonb)','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',asset)) from hard_assets where n=3;
select pg_temp.harden_reject(format('select public.register_project_asset(%L,%L,%L::jsonb)','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(asset,'{id}','"eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"'))) from hard_assets where n=3;
select pg_temp.harden_reject(format('select public.register_project_asset(%L,%L,%L::jsonb)','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',jsonb_set(asset,'{id}',(select asset->'id' from hard_assets where n=3)))) from hard_assets where n=5;
select pg_temp.harden_assert(public.cleanup_project_assets('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',(select array_agg((asset->>'id')::uuid) from hard_assets where n=3))='[]','cleanup retry is harmless');
select pg_temp.harden_reject('select public.cleanup_project_assets(''22222222-2222-4222-8222-222222222222'',''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'',array[]::uuid[])');
-- Fill to exactly 100; idempotent retry remains possible at the cap.
select public.register_project_asset('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',asset) from hard_assets where n>=5;
select pg_temp.harden_assert((select count(*)=100 from public.files),'100 registered files');
select public.register_project_asset('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',asset) from hard_assets where n=1;
select pg_temp.harden_reject(format('select public.register_project_asset(%L,%L,%L::jsonb)','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',asset)) from hard_assets where n=3;
reset role;
-- Privileged deletion of an object must not enable browser re-upload at its registered path.
delete from storage.objects where name like '%/4.png';
set local role authenticated;
select pg_temp.harden_reject($q$insert into storage.objects(bucket_id,name,metadata) values ('project-assets','11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/4.png','{"size":10,"mimetype":"image/png"}')$q$);
-- An unregistered object cannot be renamed over a missing registered object either.
do $$ declare n integer; begin
 update storage.objects set name='11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/4.png' where name like '%/3.png';
 get diagnostics n=row_count;
 perform pg_temp.harden_assert(n=0,'owner cannot rename unregistered object over registered path');
end $$;
select pg_temp.harden_assert((select count(*)=1 from public.retired_project_assets),'owner reads own retirement tombstone');
select pg_temp.harden_reject('insert into public.retired_project_assets(id,project_id,path) values (gen_random_uuid(),''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'',''forbidden'')');
select pg_temp.harden_reject('update public.retired_project_assets set path=''forbidden''');
select pg_temp.harden_reject('update public.retired_project_assets set storage_removed_at=now()');
select pg_temp.harden_reject('delete from public.retired_project_assets');
reset role;
set local role service_role;
delete from storage.objects where name like '%/3.png';
update public.retired_project_assets set storage_removed_at=now() where project_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and storage_removed_at is null;
select pg_temp.harden_assert((select count(*)=1 and bool_and(storage_removed_at is not null) from public.retired_project_assets),'service marks removal complete without deleting tombstone');
select pg_temp.harden_assert(not exists(select 1 from public.retired_project_assets where project_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and storage_removed_at is null),'successful physical removal leaves pending retry query');
select pg_temp.harden_assert(exists(select 1 from storage.objects where name like '%/1.png') and exists(select 1 from public.files where id=(select (asset->>'id')::uuid from hard_assets where n=1)),'physical retired cleanup leaves live file/object intact');
reset role;
set local role authenticated;
select pg_temp.harden_reject($q$insert into storage.objects(bucket_id,name,metadata) values ('project-assets','11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/3.png','{"size":10,"mimetype":"image/png"}')$q$);
select pg_temp.harden_assert(not exists(select 1 from storage.objects where name like '%/3.png'),'retired path cannot be re-uploaded after physical deletion');
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select pg_temp.harden_assert((select count(*)=0 from public.retired_project_assets),'nonowner retirement rows hidden');
select pg_temp.harden_assert((select count(*)=1 from public.files),'nonowner reads only live snapshot');
select pg_temp.harden_assert((select count(*)=1 from storage.objects),'nonowner reads only live objects');
reset role;
insert into public.files(id,project_id,name,kind,storage_path,mime_type,size_bytes) values
 ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','foreign.png','image','22222222-2222-4222-8222-222222222222/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/foreign.png','image/png',10);
set local role service_role;
select pg_temp.harden_assert(public.cleanup_project_assets('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',array['dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid])='[]','cleanup never deletes foreign project ids');
select pg_temp.harden_assert(exists(select 1 from public.files where id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'),'foreign metadata retained');
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
select pg_temp.harden_reject('select public.register_project_asset(null,null,null)');
select pg_temp.harden_reject('select public.cleanup_project_assets(null,null,null)');
select pg_temp.harden_reject('select * from public.retired_project_assets');
select pg_temp.harden_reject('select * from public.project_asset_cleanup_queue');
select pg_temp.harden_assert((select count(*)=1 from public.files),'anon reads live metadata');
select pg_temp.harden_assert((select count(*)=1 from storage.objects),'anon reads live objects');
reset role;
-- Direct malformed deployed references are still forbidden by strict validation.
select pg_temp.harden_reject($q$update public.projects set content_data='{"assets":[{"id":"cccccccc-cccc-4ccc-8ccc-000000000004","path":"wrong"}]}' where slug='hardening'$q$);
rollback;
