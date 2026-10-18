begin;
create table public.project_asset_cleanup_queue (
 project_id uuid not null,
 file_id uuid not null,
 created_at timestamptz not null default now(),
 primary key(project_id,file_id),
 foreign key(file_id,project_id) references public.files(id,project_id) on delete cascade
);
-- The PK starts with project_id; index the composite FK in its declared order too.
create index project_asset_cleanup_queue_file_id_project_id_idx on public.project_asset_cleanup_queue(file_id,project_id);
alter table public.project_asset_cleanup_queue enable row level security;
create policy cleanup_queue_owner_read on public.project_asset_cleanup_queue for select to authenticated using (
 exists(select 1 from public.projects p where p.id=project_id and p.owner_id=(select auth.uid()))
);
create policy cleanup_queue_owner_insert on public.project_asset_cleanup_queue for insert to authenticated with check (
 exists(select 1 from public.projects p where p.id=project_id and p.owner_id=(select auth.uid()))
);
revoke all on public.project_asset_cleanup_queue from public, anon, authenticated;
grant select, insert on public.project_asset_cleanup_queue to authenticated;
grant select, insert, update, delete on public.project_asset_cleanup_queue to service_role;

-- Retain tombstones permanently; only mark successful physical Storage removal.
alter table public.retired_project_assets add column storage_removed_at timestamptz;
commit;
