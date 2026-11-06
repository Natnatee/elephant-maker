begin;
-- Allow the existing access-control flags in submission documents without
-- requiring a backfill for older documents that omit them.
do $migration$
declare original text; definition text;
begin
  select replace(pg_get_functiondef('public.validate_submission(uuid,jsonb,boolean)'::regprocedure), chr(13), '')
    into original;
  definition := replace(
    original,
    'or d - array[',
    'or d - array[''flashCodeRequired'',''modelCodeRequired'', '
  );
  if definition = original then
    raise exception 'Submission access flags whitelist patch did not match';
  end if;
  original := definition;
  definition := replace(
    original,
    E'begin\n',
    E'begin\n if (d ? ''flashCodeRequired'' and jsonb_typeof(d->''flashCodeRequired'') is distinct from ''boolean'') or (d ? ''modelCodeRequired'' and jsonb_typeof(d->''modelCodeRequired'') is distinct from ''boolean'') then raise exception ''Invalid access flags'' using errcode=''23514''; end if;\n'
  );
  if definition = original then
    raise exception 'Submission access flags validation patch did not match';
  end if;
  execute definition;
end
$migration$;
commit;
