begin;
-- Grandfather unchanged legacy content, but require a highlight on new deployments.
do $migration$
declare definition text;
begin
 select pg_get_functiondef('public.validate_deployed_submission()'::regprocedure) into definition;
 definition := replace(definition, ' if new.content_data <> ''{}'' then', E' if new.content_data <> ''{}'' then\n if tg_op=''INSERT'' or new.content_data is distinct from old.content_data then\n if jsonb_typeof(new.content_data->''highlight'') is distinct from ''string'' or btrim(new.content_data->>''highlight'')='''' then raise exception ''Deploy requires highlight'' using errcode=''23514''; end if;\n end if;');
 execute definition;
end $migration$;
commit;
