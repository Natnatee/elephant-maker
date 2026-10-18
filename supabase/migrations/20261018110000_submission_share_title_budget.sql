begin;
-- UTF-16 code units match JavaScript String.length, not PostgreSQL code points.
create function public.validate_submission_share_title(d jsonb) returns void
language plpgsql immutable security invoker set search_path='' as $$
declare value text; units integer;
begin
 if jsonb_typeof(d->'title') is distinct from 'string' or jsonb_typeof(d->'highlight') is distinct from 'string' or btrim(d->>'highlight')='' then
 raise exception 'Deploy requires title and highlight' using errcode='23514'; end if;
 value := (d->>'title') || case when d->>'highlight'<>'' then ' : ' || (d->>'highlight') else '' end;
 select coalesce(sum(case when ascii(c)>65535 then 2 else 1 end),0) into units from regexp_split_to_table(value,'') c;
 if units>100 then raise exception 'Title + separator + highlight must not exceed 100 UTF-16 units' using errcode='23514'; end if;
end;
$$;
revoke all on function public.validate_submission_share_title(jsonb) from public,anon;
grant execute on function public.validate_submission_share_title(jsonb) to authenticated;

-- Enforce every Deploy RPC, including attempts to republish an unchanged legacy document.
-- The trigger checks changed snapshots only, so existing publications remain editable.
do $migration$
declare original text; definition text;
begin
 select replace(pg_get_functiondef('public.save_project_submission(uuid,jsonb,boolean)'::regprocedure),chr(13),'') into original;
 definition := replace(original, ' perform public.validate_submission(p_project_id,p_document,p_deploy);', E' if p_deploy then perform public.validate_submission_share_title(p_document); end if;\n perform public.validate_submission(p_project_id,p_document,p_deploy);');
 if definition=original then raise exception 'Save budget patch did not match'; end if;
 execute definition;
 select replace(pg_get_functiondef('public.validate_deployed_submission()'::regprocedure),chr(13),'') into original;
 definition := replace(original, ' if tg_op=''INSERT'' or new.content_data is distinct from old.content_data then', E' if tg_op=''INSERT'' or new.content_data is distinct from old.content_data then\n perform public.validate_submission_share_title(new.content_data);');
 if definition=original then raise exception 'Trigger budget patch did not match'; end if;
 execute definition;
end $migration$;
commit;
