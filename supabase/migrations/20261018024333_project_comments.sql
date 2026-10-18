create table public.project_comments (
  id bigint generated always as identity primary key,
  project_id uuid not null references public.projects(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  parent_id bigint,
  body text not null check (char_length(body) between 1 and 2000 and body ~ '[^[:space:]]'),
  created_at timestamptz not null default clock_timestamp(),
  unique(project_id, id),
  foreign key(project_id, parent_id) references public.project_comments(project_id, id) on delete cascade
);
create index project_comments_author_idx on public.project_comments(author_id);
create index project_comments_parent_idx on public.project_comments(project_id, parent_id);
create table public.project_comment_likes (
  comment_id bigint not null references public.project_comments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key(comment_id, user_id)
);
create index project_comment_likes_user_idx on public.project_comment_likes(user_id);
alter table public.project_comments enable row level security;
alter table public.project_comment_likes enable row level security;
revoke all on public.project_comments, public.project_comment_likes from anon, authenticated;
grant select on public.project_comments to anon, authenticated;
create policy project_comments_read on public.project_comments for select to anon, authenticated
using (exists(select 1 from public.projects p where p.id = project_id and p.status = 'published'));
-- Likes expose aggregates only. All mutations pass through the locked RPC below.
create function public.project_comments_feed(p_project_id uuid, p_before bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.projects where id = p_project_id and status = 'published' for share;
  if not found then raise exception 'Project not found' using errcode = 'P0002'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id::text, 'body', m.body, 'created_at', m.created_at,
    'author_id', m.author_id, 'author_name', p.name,
    'parent_id', m.parent_id::text, 'parent_body', parent.body, 'parent_author_name', pp.name,
    'likes', (select count(*) from public.project_comment_likes l where l.comment_id = m.id),
    'liked', exists(select 1 from public.project_comment_likes l where l.comment_id = m.id and l.user_id = auth.uid())
  ) order by m.id), '[]'::jsonb)
  from (select * from public.project_comments where project_id = p_project_id and (p_before is null or id < p_before) order by id desc limit 51) m
  join public.profiles p on p.id = m.author_id
  left join public.project_comments parent on parent.id = m.parent_id and parent.project_id = m.project_id
  left join public.profiles pp on pp.id = parent.author_id);
end;
$$;
create function public.project_comments_write(p_project_id uuid, p_action text, p_body text default null, p_parent_id bigint default null, p_comment_id bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_liked boolean; v_id bigint;
begin
  if v_user is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Login required' using errcode = '42501';
  end if;
  -- Prevent an unpublish racing with a successful write.
  perform 1 from public.projects where id = p_project_id and status = 'published' for share;
  if not found then raise exception 'Project not found' using errcode = 'P0002'; end if;
  if p_action = 'post' then
    if p_body is null or char_length(p_body) not between 1 and 2000 or p_body !~ '[^[:space:]]' then
      raise exception 'Invalid body' using errcode = '22023';
    end if;
    if p_parent_id is not null then
      perform 1 from public.project_comments where id = p_parent_id and project_id = p_project_id and parent_id is null;
      if not found then raise exception 'Invalid reply' using errcode = '22023'; end if;
    end if;
    insert into public.project_comments(project_id, body, parent_id) values(p_project_id, p_body, p_parent_id) returning id into v_id;
    return jsonb_build_object('id', v_id::text);
  elsif p_action = 'like' then
    perform 1 from public.project_comments where id = p_comment_id and project_id = p_project_id for update;
    if not found then raise exception 'Comment not found' using errcode = 'P0002'; end if;
    delete from public.project_comment_likes where comment_id = p_comment_id and user_id = v_user;
    v_liked := not found;
    if v_liked then insert into public.project_comment_likes values(p_comment_id, v_user); end if;
    return jsonb_build_object('liked', v_liked, 'likes', (select count(*) from public.project_comment_likes where comment_id = p_comment_id));
  end if;
  raise exception 'Invalid action' using errcode = '22023';
end;
$$;
revoke all on function public.project_comments_feed(uuid,bigint) from public, anon, authenticated;
revoke all on function public.project_comments_write(uuid,text,text,bigint,bigint) from public, anon, authenticated;
grant execute on function public.project_comments_feed(uuid,bigint) to anon, authenticated;
grant execute on function public.project_comments_write(uuid,text,text,bigint,bigint) to authenticated;
