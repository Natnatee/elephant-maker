-- In-app only. Keep like rows for lifetime deduplication, even after unlike/read.
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  comment_id bigint references public.project_comments(id) on delete set null,
  kind text not null check (kind in ('like', 'comment', 'reply')),
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  check (recipient_id <> actor_id)
);
create unique index notifications_like_lifetime_idx on public.notifications(actor_id, project_id, kind) where kind = 'like';
create index notifications_recipient_feed_idx on public.notifications(recipient_id, created_at desc, id desc);
create index notifications_recipient_unread_idx on public.notifications(recipient_id, project_id) where read_at is null;
create index notifications_actor_idx on public.notifications(actor_id);
create index notifications_project_idx on public.notifications(project_id);
create index notifications_comment_idx on public.notifications(comment_id);
alter table public.notifications enable row level security;
revoke all on public.notifications from public, anon, authenticated;
grant select on public.notifications to authenticated;
create policy notifications_private_read on public.notifications for select to authenticated using (
  recipient_id = (select auth.uid())
  and not coalesce(((select auth.jwt())->>'is_anonymous')::boolean, false)
  and exists(select 1 from public.projects p where p.id = project_id and p.status = 'published')
);

create function public.notify_project_reaction() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'like' then
    insert into public.notifications(recipient_id, actor_id, project_id, kind)
    select p.owner_id, new.user_id, p.id, 'like' from public.projects p
    where p.id = new.project_id and p.status = 'published' and p.owner_id <> new.user_id
    on conflict do nothing;
  end if;
  return new;
end;
$$;
create trigger project_reaction_notification after insert on public.project_reactions
for each row execute function public.notify_project_reaction();

create function public.notify_project_comment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid;
begin
  select owner_id into v_owner from public.projects where id = new.project_id and status = 'published';
  if not found then return new; end if;
  if v_owner <> new.author_id then
    insert into public.notifications(recipient_id, actor_id, project_id, comment_id, kind)
    values(v_owner, new.author_id, new.project_id, new.id, 'comment');
  end if;
  insert into public.notifications(recipient_id, actor_id, project_id, comment_id, kind)
  select parent.author_id, new.author_id, new.project_id, new.id, 'reply'
  from public.project_comments parent
  where parent.id = new.parent_id and parent.project_id = new.project_id
    and parent.author_id <> new.author_id and parent.author_id <> v_owner;
  return new;
end;
$$;
create trigger project_comment_notification after insert on public.project_comments
for each row execute function public.notify_project_comment();

-- One statement gives the page and total unread the same snapshot.
create function public.notifications_feed() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Login required' using errcode = '42501';
  end if;
  return (
    with visible as (
      select n.id, n.kind, a.name as actor_name, p.title as project_title,
        n.project_id, c.id::text as comment_id, n.created_at, n.read_at
      from public.notifications n
      join public.projects p on p.id = n.project_id and p.status = 'published'
      join public.profiles a on a.id = n.actor_id
      left join public.project_comments c on c.id = n.comment_id and c.project_id = n.project_id
      where n.recipient_id = v_user
    ), page as (select * from visible order by created_at desc, id desc limit 50)
    select jsonb_build_object(
      'items', (select coalesce(jsonb_agg(to_jsonb(page) order by created_at desc, id desc), '[]'::jsonb) from page),
      'unreadCount', (select count(*) from visible where read_at is null)
    )
  );
end;
$$;
create function public.notifications_mark_read(p_id uuid default null, p_all boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Login required' using errcode = '42501';
  end if;
  if p_all is null or not ((p_all and p_id is null) or (not p_all and p_id is not null)) then
    raise exception 'Invalid command' using errcode = '22023';
  end if;
  update public.notifications n set read_at = now()
  where n.recipient_id = v_user and n.read_at is null and (p_all or n.id = p_id)
    and exists(select 1 from public.projects p where p.id = n.project_id and p.status = 'published');
  -- Unknown/foreign IDs are indistinguishable and repeated commands are idempotent.
  return jsonb_build_object('success', true);
end;
$$;
revoke all on function public.notify_project_reaction() from public, anon, authenticated;
revoke all on function public.notify_project_comment() from public, anon, authenticated;
revoke all on function public.notifications_feed() from public, anon, authenticated;
revoke all on function public.notifications_mark_read(uuid,boolean) from public, anon, authenticated;
grant execute on function public.notifications_feed() to authenticated;
grant execute on function public.notifications_mark_read(uuid,boolean) to authenticated;
