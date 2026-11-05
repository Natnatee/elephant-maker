begin;
-- Keep legacy snapshots unchanged. Both RPC and deployed direct writes use this validator.
do $migration$
declare definition text; original text;
begin
 select replace(pg_get_functiondef('public.validate_submission(uuid,jsonb,boolean)'::regprocedure),chr(13),'') into original;
 definition := replace(original, 'or d - array[', 'or d - array[''salePrice'',');
 if definition=original then raise exception 'Sale price whitelist patch did not match'; end if;
 original := definition;
 definition := replace(original, E'begin\n', E'begin\n if d ? ''salePrice'' and d->''salePrice'' <> ''null''::jsonb then\n if jsonb_typeof(d->''salePrice'') is distinct from ''number'' then raise exception ''Invalid sale price type'' using errcode=''23514''; end if;\n if (d->>''salePrice'')::numeric < 0 or (d->>''salePrice'')::numeric > 1000000000 or trunc((d->>''salePrice'')::numeric,2) <> (d->>''salePrice'')::numeric then raise exception ''Invalid sale price range/precision'' using errcode=''23514''; end if;\n end if;\n');
 if definition=original then raise exception 'Sale price validation patch did not match'; end if;
 execute definition;
end $migration$;
commit;
