-- No fixtures or content writes: exercise UTF-16 boundaries and installed enforcement.
do $$
begin
 perform public.validate_submission_share_title(jsonb_build_object('title',repeat('ก',47),'highlight',repeat('ข',50)));
 perform public.validate_submission_share_title(jsonb_build_object('title',repeat('😀',23)||'ก','highlight',repeat('ข',50)));
 begin
 perform public.validate_submission_share_title(jsonb_build_object('title',repeat('😀',24),'highlight',repeat('ข',50)));
 raise exception 'Expected overbudget rejection';
 exception when check_violation then null;
 end;
 begin
 perform public.validate_submission_share_title(jsonb_build_object('title','Legacy','summary','Not a highlight'));
 raise exception 'Expected missing highlight rejection';
 exception when check_violation then null;
 end;
 if position('public.validate_submission_share_title(p_document)' in pg_get_functiondef('public.save_project_submission(uuid,jsonb,boolean)'::regprocedure))=0 then raise exception 'RPC budget validation missing'; end if;
 if position('public.validate_submission_share_title(new.content_data)' in pg_get_functiondef('public.validate_deployed_submission()'::regprocedure))=0 then raise exception 'Direct-write budget validation missing'; end if;
end;
$$;
