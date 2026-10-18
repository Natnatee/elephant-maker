-- Account reactions are private; only aggregate counts and the caller's state leave the RPC.
create table public.project_reactions (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('like', 'bookmark')),
  primary key (project_id, user_id, kind)
);
create index project_reactions_user_idx on public.project_reactions(user_id);
create table public.project_view_visitors (
  project_id uuid not null references public.projects(id) on delete cascade,
  visitor_id uuid not null,
  last_seen timestamptz not null default now(),
  primary key (project_id, visitor_id)
);
create table public.project_view_totals (
  project_id uuid primary key references public.projects(id) on delete cascade,
  views bigint not null default 0 check (views >= 0)
);
alter table public.project_reactions enable row level security;
alter table public.project_view_visitors enable row level security;
alter table public.project_view_totals enable row level security;
revoke all on public.project_reactions, public.project_view_visitors, public.project_view_totals from anon, authenticated;
grant select on public.project_reactions to authenticated;
create policy own_reactions on public.project_reactions for select to authenticated using (user_id = (select auth.uid()));
-- View internals intentionally have no client policies or grants.
create function public.project_engagement(p_project_id uuid, p_action text default 'get', p_active boolean default null, p_visitor uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_changed integer;
begin
  if p_action not in ('get', 'view', 'like', 'bookmark') then
    raise exception 'Invalid action' using errcode = '22023';
  end if;
  -- Serialize mutations and keep publish/unpublish from racing with engagement writes.
  perform 1 from public.projects where id = p_project_id and status = 'published' for share;
  if not found then raise exception 'Project not found' using errcode = 'P0002'; end if;
  if p_action <> 'get' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_project_id::text, 0));
  end if;
  if p_action in ('like', 'bookmark') then
    if v_user is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
      raise exception 'Login required' using errcode = '42501';
    end if;
    if p_active is null then raise exception 'Missing state' using errcode = '22023'; end if;
    if p_active then
      insert into public.project_reactions values (p_project_id, v_user, p_action) on conflict do nothing;
    else
      delete from public.project_reactions where project_id = p_project_id and user_id = v_user and kind = p_action;
    end if;
  elsif p_action = 'view' then
    if p_visitor is null then raise exception 'Missing visitor' using errcode = '22023'; end if;
    insert into public.project_view_visitors as visitors (project_id, visitor_id) values (p_project_id, p_visitor)
    on conflict (project_id, visitor_id) do update set last_seen = now()
      where visitors.last_seen <= now() - interval '24 hours';
    get diagnostics v_changed = row_count;
    if v_changed > 0 then
      insert into public.project_view_totals (project_id, views) values (p_project_id, 1)
      on conflict (project_id) do update set views = public.project_view_totals.views + 1;
    end if;
  end if;
  return jsonb_build_object(
    'likes', (select count(*) from public.project_reactions where project_id = p_project_id and kind = 'like'),
    'views', coalesce((select views from public.project_view_totals where project_id = p_project_id), 0),
    'liked', exists(select 1 from public.project_reactions where project_id = p_project_id and user_id = v_user and kind = 'like'),
    'bookmarked', exists(select 1 from public.project_reactions where project_id = p_project_id and user_id = v_user and kind = 'bookmark'),
    'authenticated', v_user is not null and not coalesce((auth.jwt()->>'is_anonymous')::boolean, false)
  );
end;
$$;
revoke all on function public.project_engagement(uuid, text, boolean, uuid) from public, anon, authenticated;
grant execute on function public.project_engagement(uuid, text, boolean, uuid) to anon, authenticated;
