-- Disposable LOCAL database only, all migrations installed; run as postgres.
\set ON_ERROR_STOP on
begin;
create function pg_temp.assert_true(ok boolean, message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %', message; end if; end;
$$;
insert into auth.users(id, raw_user_meta_data) values
 ('11111111-1111-4111-8111-111111111111','{"name":"Owner"}'),
 ('22222222-2222-4222-8222-222222222222','{"name":"Parent"}'),
 ('33333333-3333-4333-8333-333333333333','{"name":"Actor"}');
-- Isolate notification behavior from submission/asset validation requirements.
alter table public.projects disable trigger user;
insert into public.projects(id,slug,title,category,owner_id,status) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','notification-fixture','Notification fixture','อิเล็กทรอนิกส์','11111111-1111-4111-8111-111111111111','published');
alter table public.projects enable trigger user;
insert into public.project_reactions values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','like'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','33333333-3333-4333-8333-333333333333','bookmark'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','33333333-3333-4333-8333-333333333333','like');
delete from public.project_reactions where user_id='33333333-3333-4333-8333-333333333333' and kind='like';
insert into public.project_reactions values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','33333333-3333-4333-8333-333333333333','like');
select pg_temp.assert_true((select count(*)=1 from public.notifications), 'self/bookmark ignored, re-like deduplicated');
insert into public.project_comments(project_id,author_id,body) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','22222222-2222-4222-8222-222222222222','Parent'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','Owner parent');
insert into public.project_comments(project_id,author_id,body,parent_id)
select project_id,'33333333-3333-4333-8333-333333333333','Reply',id from public.project_comments where body in ('Parent','Owner parent');
select pg_temp.assert_true((select count(*)=5 from public.notifications), 'comment plus reply fanout deduplicates project owner');
insert into public.project_comments(project_id,author_id,body,parent_id)
select project_id,author_id,'Self reply',id from public.project_comments where body='Parent';
select pg_temp.assert_true((select count(*)=1 from public.notifications where kind='reply'), 'no self reply event');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',true);
select pg_temp.assert_true((select count(*)=5 from public.notifications), 'RLS only own rows');
select pg_temp.assert_true((public.notifications_feed()->>'unreadCount')::int=5, 'owner unread count');
select public.notifications_mark_read((select id from public.notifications limit 1));
select pg_temp.assert_true((public.notifications_feed()->>'unreadCount')::int=4, 'mark one');
select public.notifications_mark_read(null,true);
select pg_temp.assert_true((public.notifications_feed()->>'unreadCount')::int=0, 'mark all');
select pg_temp.assert_true(not has_table_privilege('authenticated','public.notifications','INSERT'), 'no direct insert');
select pg_temp.assert_true(not has_table_privilege('authenticated','public.notifications','UPDATE'), 'no direct update');
select pg_temp.assert_true(not has_table_privilege('authenticated','public.notifications','DELETE'), 'no direct delete');
reset role;
select pg_temp.assert_true((select read_at is null from public.notifications where kind='reply'), 'foreign recipient unchanged');
-- More than one page: total count must not be truncated.
insert into public.project_comments(project_id,author_id,body)
select 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','33333333-3333-4333-8333-333333333333','Page '||g from generate_series(1,55) g;
set local role authenticated;
select pg_temp.assert_true(jsonb_array_length(public.notifications_feed()->'items')=50, 'bounded feed');
select pg_temp.assert_true((public.notifications_feed()->>'unreadCount')::int=55, 'unread across all pages');
reset role;
delete from public.project_comments where body='Reply';
select pg_temp.assert_true(not exists(select 1 from public.notifications n left join public.project_comments c on c.id=n.comment_id where n.comment_id is not null and c.id is null), 'no dangling comment links');
update public.projects set status='draft' where slug='notification-fixture';
set local role authenticated;
select pg_temp.assert_true((select count(*)=0 from public.notifications), 'draft notifications hidden by RLS');
select pg_temp.assert_true(public.notifications_feed()='{"items":[],"unreadCount":0}'::jsonb, 'draft feed/count hidden');
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","is_anonymous":true}',true);
select pg_temp.assert_true((select count(*)=0 from public.notifications), 'anonymous session RLS');
do $$ begin
  perform public.notifications_feed(); raise exception 'Expected auth failure';
exception when insufficient_privilege then null; end; $$;
reset role;
select pg_temp.assert_true(not has_function_privilege('anon','public.notifications_feed()','EXECUTE'), 'anon RPC denied');
select pg_temp.assert_true(not has_function_privilege('authenticated','public.notify_project_comment()','EXECUTE'), 'trigger RPC denied');
rollback;
