begin;
drop policy project_assets_read on storage.objects;
create policy project_assets_read on storage.objects for select to anon, authenticated using (
 bucket_id='project-assets' and name ~ '^[^/]+/[^/]+/[^/]+(/[^/]+)*$' and name !~ '(^|/)\.{1,2}(/|$)'
 and exists(select 1 from public.projects p where p.id::text=split_part(name,'/',2) and p.owner_id::text=split_part(name,'/',1)
 and exists(select 1 from public.files f where f.project_id=p.id and f.kind='image'
 and f.storage_path || '.thumb.webp'=objects.name and exists(select 1 from jsonb_array_elements(p.content_data->'assets') a
 where a->>'id'=f.id::text and a->>'path'=f.storage_path and a->'size'=to_jsonb(f.size_bytes)
 and a->>'mimeType'=f.mime_type and (a->>'sha256') is not distinct from f.sha256)
 and (p.owner_id=(select auth.uid()) or p.status='published'))
));
create policy project_assets_thumbnail_update on storage.objects for update to authenticated using (
 bucket_id='project-assets' and name like '%.thumb.webp'
 and exists(select 1 from public.projects p
 where p.id::text=split_part(name,'/',2) and p.owner_id::text=split_part(name,'/',1) and p.owner_id=(select auth.uid()))
) with check (
 bucket_id='project-assets' and name like '%.thumb.webp'
 and exists(select 1 from public.projects p
 where p.id::text=split_part(name,'/',2) and p.owner_id::text=split_part(name,'/',1) and p.owner_id=(select auth.uid()))
);
commit;
