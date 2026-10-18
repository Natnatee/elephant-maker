create table public.feedback_messages (
  id bigint generated always as identity primary key,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000 and body ~ '[^[:space:]]'),
  created_at timestamptz not null default clock_timestamp()
);
create index feedback_messages_author_idx on public.feedback_messages(author_id);
create table public.feedback_likes (
  message_id bigint not null references public.feedback_messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (message_id, user_id)
);
create index feedback_likes_user_idx on public.feedback_likes(user_id);
alter table public.feedback_messages enable row level security;
alter table public.feedback_likes enable row level security;
revoke all on public.feedback_messages, public.feedback_likes from anon, authenticated;
grant select on public.feedback_messages, public.feedback_likes to anon, authenticated;
grant insert(body) on public.feedback_messages to authenticated;
grant usage on sequence public.feedback_messages_id_seq to authenticated;
create policy feedback_read on public.feedback_messages for select to anon, authenticated using (true);
create policy feedback_post on public.feedback_messages for insert to authenticated with check (author_id = (select auth.uid()));
create policy feedback_likes_read on public.feedback_likes for select to anon, authenticated using (true);

create function public.feedback_feed(p_before bigint default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id::text, 'body', m.body, 'created_at', m.created_at,
    'author_id', m.author_id, 'author_name', p.name,
    'likes', (select count(*) from public.feedback_likes l where l.message_id = m.id),
    'liked', exists(select 1 from public.feedback_likes l where l.message_id = m.id and l.user_id = (select auth.uid()))
  ) order by m.id), '[]'::jsonb)
  from (select * from public.feedback_messages where p_before is null or id < p_before order by id desc limit 51) m
  join public.profiles p on p.id = m.author_id;
$$;
revoke all on function public.feedback_feed(bigint) from public, anon, authenticated;
grant execute on function public.feedback_feed(bigint) to anon, authenticated;

create function public.feedback_toggle_like(p_message_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_liked boolean;
begin
  if v_user is null then raise exception 'Login required' using errcode = '42501'; end if;
  -- Serialize toggles and the returned count for this message.
  perform 1 from public.feedback_messages where id = p_message_id for update;
  if not found then raise exception 'Message not found' using errcode = 'P0002'; end if;
  delete from public.feedback_likes where message_id = p_message_id and user_id = v_user;
  v_liked := not found;
  if v_liked then insert into public.feedback_likes(message_id, user_id) values (p_message_id, v_user); end if;
  return jsonb_build_object('liked', v_liked, 'likes', (select count(*) from public.feedback_likes where message_id = p_message_id));
end;
$$;
revoke all on function public.feedback_toggle_like(bigint) from public, anon, authenticated;
grant execute on function public.feedback_toggle_like(bigint) to authenticated;
