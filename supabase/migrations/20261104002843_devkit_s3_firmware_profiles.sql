begin;
-- Patch the current definition, preserving earlier submission features and grants.
do $migration$
declare original text; definition text;
begin
 select pg_get_functiondef('public.validate_submission(uuid,jsonb,boolean)'::regprocedure) into original;
 if position('d->>''boardId'' not in ('''',''esp32-c3-supermini'',''esp32-cyd'')' in original)=0
 or position('d->>''boardId'' not in (''esp32-c3-supermini'',''esp32-cyd'')' in original)=0 then
   raise exception 'Firmware board allowlist patch did not match; apply prior migrations first';
 end if;
 definition := replace(original, 'd->>''boardId'' not in ('''',''esp32-c3-supermini'',''esp32-cyd'')', 'd->>''boardId'' not in ('''',''esp32-c3-supermini'',''esp32-cyd'',''esp32-devkit'',''esp32-s3-n16r8'')');
 definition := replace(definition, 'd->>''boardId'' not in (''esp32-c3-supermini'',''esp32-cyd'')', 'd->>''boardId'' not in (''esp32-c3-supermini'',''esp32-cyd'',''esp32-devkit'',''esp32-s3-n16r8'')');
 execute definition;
end $migration$;
-- Existing files.size_bytes / register_project_asset allow 16 MiB firmware;
-- project-assets already allows 50 MiB. Assert rather than silently widen policy.
do $limits$
begin
 if not exists (select 1 from storage.buckets where id='project-assets'
   and (file_size_limit is null or file_size_limit >= 16777216)) then
   raise exception 'project-assets bucket must allow at least 16 MiB';
 end if;
end $limits$;
commit;
