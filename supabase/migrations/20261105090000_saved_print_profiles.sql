-- No model data. Public access is by UUID only, never an enumerable table/feed.
create function public.print_profile_settings_valid(s jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare o jsonb; p jsonb; k text;
begin
  if jsonb_typeof(s) <> 'object' or octet_length(s::text) > 8192 then return false; end if;
  if s ? 'printOptions' then
    o := s->'printOptions';
    if jsonb_typeof(o) <> 'object' or not (o ?& array['layerHeight','infillPercent','infillPattern','wallLoops','supportMode','supportOnBuildPlateOnly','brimWidth']) or o - array['layerHeight','infillPercent','infillPattern','wallLoops','supportMode','supportOnBuildPlateOnly','brimWidth'] <> '{}'::jsonb then return false; end if;
    if not coalesce((o->>'infillPattern') in ('default','grid','gyroid','rectilinear'), false) or not coalesce((o->>'supportMode') in ('off','normal','tree'), false) or jsonb_typeof(o->'supportOnBuildPlateOnly') <> 'boolean' then return false; end if;
    if o->'layerHeight' <> 'null'::jsonb and (jsonb_typeof(o->'layerHeight') <> 'number' or (o->>'layerHeight')::numeric not between 0.04 and 0.64) then return false; end if;
    if o->'infillPercent' <> 'null'::jsonb and (jsonb_typeof(o->'infillPercent') <> 'number' or (o->>'infillPercent')::numeric not between 0 and 100) then return false; end if;
    if o->'wallLoops' <> 'null'::jsonb and (jsonb_typeof(o->'wallLoops') <> 'number' or (o->>'wallLoops')::numeric not between 1 and 10 or mod((o->>'wallLoops')::numeric, 1) <> 0) then return false; end if;
    if jsonb_typeof(o->'brimWidth') <> 'number' or (o->>'brimWidth')::numeric not between 0 and 20 then return false; end if;
  end if;
  if s ? 'pricing' then
    p := s->'pricing';
    if jsonb_typeof(p) <> 'object' or not (p ?& array['mode','ratePerMinute','firstHourRate','additionalHourRate','includeFilament','filamentPricePerKg']) or p - array['mode','ratePerMinute','firstHourRate','additionalHourRate','includeFilament','filamentPricePerKg'] <> '{}'::jsonb then return false; end if;
    if not coalesce((p->>'mode') in ('simple','tiered'), false) or jsonb_typeof(p->'includeFilament') <> 'boolean' then return false; end if;
    foreach k in array array['ratePerMinute','firstHourRate','additionalHourRate','filamentPricePerKg'] loop
      if jsonb_typeof(p->k) <> 'number' or (p->>k)::numeric < 0 or (p->>k)::numeric > (case when k = 'ratePerMinute' then 1000 when k = 'filamentPricePerKg' then 1000000 else 60000 end) then return false; end if;
    end loop;
  end if;
  return true;
exception when others then return false;
end;
$$;
create table public.print_profiles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  settings jsonb not null check (
    jsonb_typeof(settings) = 'object'
    and settings ?& array['version','profileId','ironing','support']
    and settings - array['version','profileId','ironing','support','printOptions','pricing'] = '{}'::jsonb
        and public.print_profile_settings_valid(settings)
    and settings->'version' = '1'::jsonb
    and jsonb_typeof(settings->'profileId') = 'string'
    and char_length(settings->>'profileId') between 1 and 200
    and jsonb_typeof(settings->'ironing') = 'boolean'
    and jsonb_typeof(settings->'support') = 'boolean'
  ),
  is_default boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create index print_profiles_owner_idx on public.print_profiles(owner_id, created_at, id);
create unique index print_profiles_one_default_idx on public.print_profiles(owner_id) where is_default;
alter table public.print_profiles enable row level security;
-- All access goes through the function; direct writes cannot bypass count/default enforcement.
revoke all on public.print_profiles from public, anon, authenticated;

create function public.print_profiles_api(p_action text, p_id uuid default null, p_payload jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_row public.print_profiles;
  v_default boolean;
  v_count integer;
begin
  if p_action = 'get' then
    select * into v_row from public.print_profiles where id = p_id;
    if not found then raise exception 'Not found' using errcode = 'P0002'; end if;
    -- Do not disclose owner identity or their default preference on shared reads.
    return jsonb_build_object('id', v_row.id, 'name', v_row.name, 'settings', v_row.settings);
  end if;
  if v_user is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Login required' using errcode = '42501';
  end if;
  if p_action = 'list' then
    return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'settings', settings,
      'isDefault', is_default, 'createdAt', created_at, 'updatedAt', updated_at) order by created_at, id), '[]'::jsonb)
      from public.print_profiles where owner_id = v_user);
  end if;
  if p_action not in ('create', 'update', 'delete') or p_action is null then
    raise exception 'Invalid action' using errcode = '22023';
  end if;
  -- Serialize all mutations for an owner, including concurrent first inserts/default changes.
  perform 1 from public.profiles where id = v_user for update;
  if not found then raise exception 'Login required' using errcode = '42501'; end if;
  if p_action <> 'create' then
    select * into v_row from public.print_profiles where id = p_id and owner_id = v_user;
    if not found then raise exception 'Not found' using errcode = 'P0002'; end if;
  end if;
  if p_action = 'delete' then
    delete from public.print_profiles where id = v_row.id;
    if v_row.is_default then
      update public.print_profiles set is_default = true, updated_at = clock_timestamp()
      where id = (select id from public.print_profiles where owner_id = v_user order by created_at, id limit 1);
    end if;
    return jsonb_build_object('deleted', p_id);
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object'
    or not (p_payload ?& array['name','settings'])
    or p_payload - array['name','settings','isDefault'] <> '{}'::jsonb
    or jsonb_typeof(p_payload->'name') <> 'string'
    or char_length(btrim(p_payload->>'name')) not between 1 and 80
    or (p_payload ? 'isDefault' and jsonb_typeof(p_payload->'isDefault') <> 'boolean') then
    raise exception 'Invalid payload' using errcode = '22023';
  end if;
  select count(*) into v_count from public.print_profiles where owner_id = v_user;
  if p_action = 'create' and v_count >= 5 then raise exception 'Maximum 5 profiles' using errcode = 'P0003'; end if;
  v_default := v_count = 0 or coalesce((p_payload->>'isDefault')::boolean, false)
    or (p_action = 'update' and v_row.is_default);
  -- A current default stays default unless another profile is explicitly promoted.
  if v_default then
    update public.print_profiles set is_default = false, updated_at = clock_timestamp() where owner_id = v_user and is_default;
  end if;
  begin
    if p_action = 'create' then
      insert into public.print_profiles(owner_id, name, settings, is_default)
      values(v_user, btrim(p_payload->>'name'), p_payload->'settings', v_default) returning * into v_row;
    else
      update public.print_profiles set name = btrim(p_payload->>'name'), settings = p_payload->'settings',
        is_default = v_default, updated_at = clock_timestamp() where id = p_id and owner_id = v_user returning * into v_row;
    end if;
  exception when check_violation or not_null_violation then
    raise exception 'Invalid settings' using errcode = '22023';
  end;
  return jsonb_build_object('id', v_row.id, 'name', v_row.name, 'settings', v_row.settings,
    'isDefault', v_row.is_default, 'createdAt', v_row.created_at, 'updatedAt', v_row.updated_at);
end;
$$;
revoke all on function public.print_profiles_api(text, uuid, jsonb) from public;
grant execute on function public.print_profiles_api(text, uuid, jsonb) to anon, authenticated;
