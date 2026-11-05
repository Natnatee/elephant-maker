-- Disposable local database only, after all migrations. Always rolls back fixtures.
begin;
create function pg_temp.assert_true(ok boolean, message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %',message; end if; end;
$$;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111');
insert into public.projects(id,slug,title,category,owner_id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','sale-price-test','','อิเล็กทรอนิกส์','11111111-1111-4111-8111-111111111111');
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $test$
declare
 pid uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 d jsonb := '{"version":1,"id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","title":"","category":"","tags":[],"summary":"","highlight":"","coverId":null,"galleryIds":[],"firmwareId":null,"boardId":"","modelIds":[],"assets":[],"materials":[],"blocks":[],"contacts":[]}';
 price jsonb; saved jsonb;
begin
 -- Missing stays valid; existing JSON snapshots need no backfill.
 perform public.save_project_submission(pid,d,false);
 for price in select value from jsonb_array_elements('[null,0,0.01,0.29,19.99,999999999.99,1000000000]'::jsonb) loop
 perform public.save_project_submission(pid,d || jsonb_build_object('salePrice',price),false);
 select document into saved from public.project_drafts where project_id=pid;
 perform pg_temp.assert_true(saved->'salePrice'=price,'RPC preserves price including null and zero');
 perform pg_temp.assert_true((select content_data='{}' from public.projects where id=pid),'Save must not publish price');
 end loop;
 for price in select value from jsonb_array_elements('["","10",false,[],{},-0.01,1000000000.01,0.001,1.00000000000001]'::jsonb) loop
 begin
 perform public.save_project_submission(pid,d || jsonb_build_object('salePrice',price),false);
 raise exception 'Expected price rejection: %',price;
 exception when check_violation then null;
 end;
 end loop;
 begin
 perform public.save_project_submission(pid,d || '{"unknownField":1}'::jsonb,false);
 raise exception 'Unknown fields must still be rejected';
 exception when check_violation then null;
 end;
end $test$;
rollback;
