begin;
-- Preserve the deployed validator and its permissions; widen only the board allowlist.
do $migration$
declare original text; definition text;
begin
 select pg_get_functiondef('public.validate_submission(uuid,jsonb,boolean)'::regprocedure) into original;
 if position('d->>''boardId'' not in ('''',''esp32-c3-supermini'')' in original)=0
 or position('d->>''boardId'' <> ''esp32-c3-supermini''' in original)=0 then
   raise exception 'Firmware board allowlist patch did not match';
 end if;
 definition := replace(original, 'd->>''boardId'' not in ('''',''esp32-c3-supermini'')', 'd->>''boardId'' not in ('''',''esp32-c3-supermini'',''esp32-cyd'')');
 definition := replace(definition, 'd->>''boardId'' <> ''esp32-c3-supermini''', 'd->>''boardId'' not in (''esp32-c3-supermini'',''esp32-cyd'')');
 execute definition;
end $migration$;
commit;
