-- Run against a disposable LOCAL Supabase database as postgres; never production.
\set ON_ERROR_STOP on
begin;
create function pg_temp.assert_true(ok boolean, message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %', message; end if; end;
$$;
create function pg_temp.expect_error(statement text, expected_state text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then
    if sqlstate = expected_state then return; end if;
    raise exception 'Unexpected SQLSTATE %, wanted %: %', sqlstate, expected_state, sqlerrm;
  end;
  raise exception 'Expected SQLSTATE % for: %', expected_state, statement;
end;
$$;
insert into auth.users(id, raw_user_meta_data) values
 ('11111111-1111-4111-8111-111111111111','{"display_name":"Owner","avatar_url":"javascript:bad","role":"admin"}'),
 ('22222222-2222-4222-8222-222222222222','{"full_name":"Other"}');
select pg_temp.assert_true((select name = 'Owner' and avatar = '' and contacts = '{}'::jsonb from public.profiles where id = '11111111-1111-4111-8111-111111111111'), 'safe auth profile trigger');
-- Display names support Thai and duplicates, regardless of provider.
insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values
 ('33333333-3333-4333-8333-333333333333','private@example.test','{"provider":"email"}','{"name":"ช่างไทย","display_name":"Ignored","username":"ignored"}'),
 ('44444444-4444-4444-8444-444444444444','oauth@example.test','{"provider":"google"}','{"full_name":"ช่างไทย","avatar_url":"https://example.test/avatar.png"}');
select pg_temp.assert_true((select count(*) = 2 from public.profiles where name = 'ช่างไทย'), 'signup and OAuth preserve duplicate Thai names');
select pg_temp.assert_true((select avatar = 'https://example.test/avatar.png' from public.profiles where id = '44444444-4444-4444-8444-444444444444'), 'OAuth safe avatar');
insert into auth.users(id,email,raw_user_meta_data) values
 ('66666666-6666-4666-8666-666666666666','never-public@example.test','{"username":"not_a_name"}'),
 ('77777777-7777-4777-8777-777777777777','blank@example.test','{"name":"  ","display_name":"ชื่อสำรอง"}'),
 ('88888888-8888-4888-8888-888888888888','control@example.test','{"name":"\u0001","avatar_url":"http://unsafe.test/a"}');
select pg_temp.assert_true((select count(*) = 2 and bool_and(name = 'Maker' and avatar = '') from public.profiles where id in ('66666666-6666-4666-8666-666666666666','88888888-8888-4888-8888-888888888888')), 'no username or auth-email fallback');
select pg_temp.assert_true((select name = 'ชื่อสำรอง' from public.profiles where id = '77777777-7777-4777-8777-777777777777'), 'blank name fallback');
select pg_temp.assert_true(not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name in ('username','email')), 'no public username or email column');
insert into public.projects(id,slug,title,summary,category,cover,owner_id,status) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','rls-public','Public','Summary','อิเล็กทรอนิกส์','cover.jpg','11111111-1111-4111-8111-111111111111','published'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','rls-draft','Draft','','งานพิมพ์ 3D','','22222222-2222-4222-8222-222222222222','draft');
insert into public.steps(project_id,"order",title) select id,1,'Step' from public.projects where slug in ('rls-public','rls-draft');
insert into public.materials(project_id,name) select id,'Material' from public.projects where slug in ('rls-public','rls-draft');
insert into public.files(id,project_id,name,kind,license,storage_path,size_bytes,sha256) values
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','firmware.bin','firmware','MIT','11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/firmware.bin',1,repeat('a',64)),
 ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','draft.bin','firmware','MIT','22222222-2222-4222-8222-222222222222/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/draft.bin',null,null);
insert into public.step_files(project_id,step_id,file_id)
 select s.project_id,s.id,f.id from public.steps s join public.files f on f.project_id = s.project_id
 where s.project_id in ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
insert into public.firmware_releases(id,project_id,version,chip,board) values
 ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','1','esp32','devkit'),
 ('ffffffff-ffff-4fff-8fff-ffffffffffff','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','1','esp32','devkit');
insert into public.firmware_parts(project_id,release_id,file_id,"offset") values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','cccccccc-cccc-4ccc-8ccc-cccccccccccc','0x1000'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','ffffffff-ffff-4fff-8fff-ffffffffffff','dddddddd-dddd-4ddd-8ddd-dddddddddddd','0x1000');
insert into public.project_tags select p.id,t.id from public.projects p cross join public.tags t where p.slug in ('rls-public','rls-draft') and t.slug = 'electronics';
-- Metadata rows only: no Storage API / real uploads in this SQL test.
insert into storage.objects(bucket_id,name) values
 ('project-assets','11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/firmware.bin'),
 ('project-assets','22222222-2222-4222-8222-222222222222/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/draft.bin');

-- Public assets require a complete deployed snapshot, not just published status.

insert into public.files(id,project_id,name,kind,storage_path,mime_type,size_bytes) values
 ('99999999-9999-4999-8999-999999999999','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cover.png','image','11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cover.png','image/png',1);
insert into storage.objects(bucket_id,name) values ('project-assets','11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cover.png');
update public.projects p set cover='11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cover.png',
 content_data=jsonb_build_object(
 'version',1,'id',p.id,'title',p.title,'summary',p.summary,'category',p.category,
 'coverId','99999999-9999-4999-8999-999999999999','galleryIds','[]'::jsonb,
 'firmwareId','cccccccc-cccc-4ccc-8ccc-cccccccccccc','boardId','esp32-c3-supermini','modelIds','[]'::jsonb,
 'assets',(select jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'path',f.storage_path,'size',f.size_bytes,'mimeType',f.mime_type,'kind',f.kind,'sha256',f.sha256)) from public.files f where f.project_id=p.id),
 'materials','[]'::jsonb,'blocks','[]'::jsonb,'contacts','[]'::jsonb)
 where p.slug='rls-public';

set local role anon;
select set_config('request.jwt.claim.sub','',true);
select set_config('request.jwt.claims','{"role":"anon"}',true);
select pg_temp.assert_true((select count(*) = 1 from public.projects where slug in ('rls-public','rls-draft')), 'anon published only');
do $$ declare t text; n integer; begin
 foreach t in array array['steps','step_files','materials','files','firmware_releases','firmware_parts','project_tags'] loop
  execute format('select count(*) from public.%I where project_id in (''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'',''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'')',t) into n;
  perform pg_temp.assert_true(n = case when t = 'files' then 2 else 1 end,'anon child visibility: ' || t);
 end loop;
end $$;
select pg_temp.assert_true((select count(*) = 1 from storage.objects where bucket_id = 'project-assets' and name like '%/firmware.bin'), 'anon published asset');
select pg_temp.assert_true((select count(*) = 0 from storage.objects where name like '%/draft.bin'), 'anon draft asset hidden');
select pg_temp.assert_true(not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'email'), 'profiles never expose auth email');
select pg_temp.expect_error('select email from auth.users','42501');
select pg_temp.expect_error('update public.profiles set name = ''Anonymous''','42501');
select pg_temp.expect_error('insert into public.tags(name,slug) values (''Bad'',''bad'')','42501');
select pg_temp.expect_error('update public.projects set title = ''Bad''','42501');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select set_config('request.jwt.claims','{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}',true);
select pg_temp.assert_true((select count(*) = 2 from public.projects where slug in ('rls-public','rls-draft')), 'owner reads own draft and public');
select pg_temp.assert_true((select count(*) = 1 from storage.objects where name like '%/draft.bin'), 'owner draft asset');
update public.profiles set name = 'ช่างไทย' where id = '22222222-2222-4222-8222-222222222222';
select pg_temp.assert_true((select count(*) = 3 from public.profiles where name = 'ช่างไทย'), 'owner can rename to duplicate');
update public.profiles set name = 'Forbidden' where id = '11111111-1111-4111-8111-111111111111';
select pg_temp.assert_true((select name = 'Owner' from public.profiles where id = '11111111-1111-4111-8111-111111111111'), 'cannot rename another member');
select pg_temp.expect_error('select email from auth.users','42501');
update public.profiles set bio = 'Owner bio' where id = '22222222-2222-4222-8222-222222222222';
update public.projects set title = 'Edited draft' where slug = 'rls-draft';
select pg_temp.assert_true((select title = 'Edited draft' from public.projects where slug = 'rls-draft'), 'owner update');
select pg_temp.expect_error('update public.projects set featured = true where slug = ''rls-draft''','42501');
select pg_temp.expect_error('insert into public.projects(slug,title,category,owner_id,featured) values (''bad-feature'',''Bad'',''ยานยนต์'',''22222222-2222-4222-8222-222222222222'',true)','42501');
select pg_temp.expect_error('insert into public.tags(name,slug) values (''Bad'',''bad'')','42501');
select pg_temp.expect_error('insert into public.steps(project_id,"order",title) values (''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'',2,''Bad'')','42501');
-- File paths are validated by a BEFORE trigger; clear the path to isolate the RLS check.
select pg_temp.expect_error('update public.files set project_id = ''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'', storage_path = null where project_id = ''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb''','42501');
do $$ declare t text; begin
 foreach t in array array['steps','step_files','materials','firmware_releases','firmware_parts','project_tags'] loop
  perform pg_temp.expect_error(format('update public.%I set project_id = ''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'' where project_id = ''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb''',t),'42501');
 end loop;
end $$;
select pg_temp.expect_error('insert into public.step_files(project_id,step_id,file_id,position) select project_id,id,''cccccccc-cccc-4ccc-8ccc-cccccccccccc'',2 from public.steps where project_id = ''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb''','23503');
select pg_temp.expect_error('insert into public.step_files(project_id,step_id,file_id,position) select project_id,id,''cccccccc-cccc-4ccc-8ccc-cccccccccccc'',2 from public.steps where project_id = ''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa''','42501');
select pg_temp.expect_error('update public.projects set owner_id = ''11111111-1111-4111-8111-111111111111'' where slug = ''rls-draft''','42501');
select pg_temp.expect_error('update public.projects set status = ''published'' where slug = ''rls-draft''','23514');
select pg_temp.expect_error('insert into public.firmware_parts(project_id,release_id,file_id,"offset") values (''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'',''ffffffff-ffff-4fff-8fff-ffffffffffff'',''cccccccc-cccc-4ccc-8ccc-cccccccccccc'',''0x2000'')','23503');
select pg_temp.expect_error('insert into public.firmware_parts(project_id,release_id,file_id,"offset") values (''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'',''ffffffff-ffff-4fff-8fff-ffffffffffff'',''dddddddd-dddd-4ddd-8ddd-dddddddddddd'',''bad'')','23514');
select pg_temp.expect_error('insert into public.firmware_parts(project_id,release_id,file_id,"offset") values (''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'',''ffffffff-ffff-4fff-8fff-ffffffffffff'',''dddddddd-dddd-4ddd-8ddd-dddddddddddd'',''0x01000'')','23505');
select pg_temp.expect_error('update public.files set storage_path = ''11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/wrong.bin'' where id = ''dddddddd-dddd-4ddd-8ddd-dddddddddddd''','42501');
select pg_temp.expect_error('insert into storage.objects(bucket_id,name) values (''project-assets'',''11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/bad.bin'')','42501');
select pg_temp.expect_error('insert into storage.objects(bucket_id,name) values (''project-assets'',''22222222-2222-4222-8222-222222222222/not-a-uuid/bad.bin'')','42501');
insert into storage.objects(bucket_id,name) values ('project-assets','22222222-2222-4222-8222-222222222222/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/owner.bin');
do $$ declare n integer; begin
 update storage.objects set metadata='{"size":99}' where name like '%/owner.bin';
 get diagnostics n=row_count;
 perform pg_temp.assert_true(n=0,'owner pending object UPDATE denied');
 delete from storage.objects where name like '%/owner.bin';
 get diagnostics n=row_count;
 perform pg_temp.assert_true(n=0,'owner pending object DELETE denied');
 perform pg_temp.assert_true(exists(select 1 from storage.objects where name like '%/owner.bin'),'owner pending upload INSERT preserved');
end $$;
insert into public.steps(project_id,"order",title) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',2,'Owner step');
delete from public.steps where project_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' and "order" = 2;
-- Ready projects need meaningful steps, not materials or compatibility/device data.
insert into public.projects(slug,title,summary,category,cover,owner_id,readiness) values
 ('rls-text-only','Text only','Summary','อิเล็กทรอนิกส์','cover.jpg','22222222-2222-4222-8222-222222222222','ready'),
 ('rls-file-only','File only','Summary','อิเล็กทรอนิกส์','cover.jpg','22222222-2222-4222-8222-222222222222','ready');
select pg_temp.expect_error('update public.projects set status = ''published'' where slug = ''rls-text-only''','23514');
insert into public.steps(project_id,"order") select id,1 from public.projects where slug in ('rls-text-only','rls-file-only');
select pg_temp.assert_true((select bool_and(title = '' and description = '') from public.steps where project_id in (select id from public.projects where slug in ('rls-text-only','rls-file-only'))), 'optional step title and description defaults');
update public.steps set description = '   ' where project_id = (select id from public.projects where slug = 'rls-text-only');
select pg_temp.expect_error('update public.projects set status = ''published'' where slug = ''rls-text-only''','23514');
update public.steps set description = 'Follow these instructions.' where project_id = (select id from public.projects where slug = 'rls-text-only');
update public.projects set status = 'published' where slug = 'rls-text-only';
-- Every step must contain text or an attachment, even if another step is complete.
insert into public.steps(project_id,"order") select id,2 from public.projects where slug = 'rls-file-only';
-- Only the admin finalizer can create metadata; retain legacy readiness fixtures.
reset role;
insert into public.files(project_id,name,kind) select id,'guide.md','text' from public.projects where slug = 'rls-file-only';
set local role authenticated;
select pg_temp.assert_true((select license = 'All rights reserved' from public.files where project_id = (select id from public.projects where slug = 'rls-file-only')), 'safe default file license');
insert into public.step_files(project_id,step_id,file_id)
 select s.project_id,s.id,f.id from public.steps s join public.files f on f.project_id = s.project_id
 where s.project_id = (select id from public.projects where slug = 'rls-file-only') and s."order" = 1;
select pg_temp.expect_error('update public.projects set status = ''published'' where slug = ''rls-file-only''','23514');
select pg_temp.expect_error('update public.files set license = ''MIT''','42501');
select pg_temp.expect_error('update public.projects set status = ''published'' where slug = ''rls-file-only''','23514');
insert into public.step_files(project_id,step_id,file_id)
 select s.project_id,s.id,f.id from public.steps s join public.files f on f.project_id = s.project_id
 where s.project_id = (select id from public.projects where slug = 'rls-file-only') and s."order" = 2;
reset role;
update public.files set license = '' where project_id = (select id from public.projects where slug = 'rls-file-only');
set local role authenticated;
select pg_temp.expect_error('update public.projects set status = ''published'' where slug = ''rls-file-only''','23514');
reset role;
update public.files set license = 'MIT' where project_id = (select id from public.projects where slug = 'rls-file-only');
set local role authenticated;
update public.projects set status = 'published' where slug = 'rls-file-only';
reset role;
select pg_temp.expect_error('update public.files set license = '''' where project_id = (select id from public.projects where slug = ''rls-file-only'')','23514');
set local role authenticated;
select pg_temp.assert_true((select count(*) = 2 and bool_and(status = 'published' and compatibility_notes = '' and contacts = '{}'::jsonb) from public.projects where slug in ('rls-text-only','rls-file-only')), 'text-only and licensed file-only readiness without compatibility');
select pg_temp.assert_true((select count(*) = 0 from public.materials where project_id in (select id from public.projects where slug in ('rls-text-only','rls-file-only'))), 'ready publication does not require materials');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',true);
select pg_temp.assert_true((select count(*) = 0 from public.projects where slug = 'rls-draft'), 'nonowner draft hidden');
do $$ declare t text; n integer; begin
 foreach t in array array['steps','step_files','materials','files','firmware_releases','firmware_parts','project_tags'] loop
  execute format('select count(*) from public.%I where project_id = ''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb''',t) into n;
  perform pg_temp.assert_true(n = 0,'nonowner child hidden: ' || t);
  if t='files' then
   perform pg_temp.expect_error('update public.files set project_id=project_id','42501');
   perform pg_temp.expect_error('delete from public.files','42501');
   continue;
  end if;
  execute format('update public.%I set project_id = project_id where project_id = ''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb''',t);
  get diagnostics n = row_count;
  perform pg_temp.assert_true(n = 0,'nonowner update filtered: ' || t);
  execute format('delete from public.%I where project_id = ''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb''',t);
  get diagnostics n = row_count;
  perform pg_temp.assert_true(n = 0,'nonowner delete filtered: ' || t);
 end loop;
 update public.projects set title = 'Hijacked' where slug = 'rls-draft';
 get diagnostics n = row_count;
 perform pg_temp.assert_true(n = 0,'nonowner project update filtered');
 update public.profiles set bio = 'Hijacked' where id = '22222222-2222-4222-8222-222222222222';
 get diagnostics n = row_count;
 perform pg_temp.assert_true(n = 0,'nonowner profile update filtered');
  update public.profiles set name = 'Stolen name' where id = '44444444-4444-4444-8444-444444444444';
  get diagnostics n = row_count;
  perform pg_temp.assert_true(n = 0,'nonowner OAuth name update filtered');
  update public.profiles set name = 'Stolen name' where id = '22222222-2222-4222-8222-222222222222';
  get diagnostics n = row_count;
  perform pg_temp.assert_true(n = 0,'nonowner name update filtered');
end $$;
select pg_temp.assert_true((select count(*) = 0 from storage.objects where name like '%/draft.bin'), 'nonowner draft storage hidden');
reset role;
select pg_temp.assert_true((select bio = 'Owner bio' from public.profiles where id = '22222222-2222-4222-8222-222222222222'), 'profile unchanged');
select pg_temp.assert_true((select not public from storage.buckets where id = 'project-assets'), 'bucket private');
rollback;
\echo 'RLS tests passed; all fixtures rolled back.'
