-- Character Forge online profiles: run this once in your Supabase project's SQL
-- editor. Running it again is safe; it updates the functions and keeps your data.
--
-- How it works
-- * Anyone who opens the site sees the list of profiles and can pick one, make
--   one, or delete one. There are no passwords, so picking a profile is not
--   proof of who you are: anyone can pick any profile.
-- * Each character belongs to one profile. It can only be changed or deleted
--   while using that profile (the database checks this); others can view it.
-- * The website only holds the public "publishable"/"anon" key, which anyone can
--   read. The tables are closed to it: it can only call the cf_* functions.
-- * Nothing is lost to an edit or a delete. Before a character is overwritten
--   the old copy is kept (at most one per 10 minutes of editing, always before
--   a delete or a restore). A deleted profile, with its characters, can be
--   restored by anyone for 30 days. Only cf_prune(), run nightly by the
--   database, removes anything for good.
-- * Caps (see cf_limits) stop anyone from filling the free tier.
-- * Parties: a character can be in one party. The profile that starts a party
--   adds heroes to it (anyone's) and can take them out; a hero's own profile
--   can take it out of its party. The party log is a shared, read-only record that only the party
--   functions write to; lines older than 30 days are removed by cf_prune().
--
-- Upgrading from the group-code version: this drops the old group tables and
-- everything in them.

do $$
begin
  if to_regclass('public.cf_groups') is not null then
    drop table if exists public.cf_versions, public.cf_heroes, public.cf_portraits,
      public.cf_profiles, public.cf_rate, public.cf_groups cascade;
    drop function if exists public.cf_gid(text), public.cf_group(text), public.cf_tick(text),
      public.cf_new_group(), public.cf_check_group(text), public.cf_add_profile(text, text),
      public.cf_pull(text, timestamptz), public.cf_save(text, text, integer, jsonb, boolean, uuid, boolean),
      public.cf_history(text, text), public.cf_version(text, bigint), public.cf_put_portrait(text, text, text),
      public.cf_get_portraits(text, text[]), public.cf_create_group(text),
      public.cf_keep(text, text, jsonb, boolean, timestamptz, uuid, text);
  end if;
end $$;

-- Tables -------------------------------------------------------------------

create table if not exists public.cf_profiles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
-- Names are unique among profiles that aren't deleted.
create unique index if not exists cf_profiles_name on public.cf_profiles (lower(btrim(name))) where deleted_at is null;

create table if not exists public.cf_heroes (
  id text primary key check (char_length(id) between 1 and 64),
  profile_id uuid not null references public.cf_profiles (id) on delete cascade,
  rev integer not null default 1,
  data jsonb not null check (octet_length(data::text) <= 65536),
  deleted boolean not null default false,
  updated_at timestamptz not null default now()
);
create index if not exists cf_heroes_profile on public.cf_heroes (profile_id, updated_at);

create table if not exists public.cf_versions (
  id bigserial primary key,
  hero_id text not null,
  profile_id uuid not null references public.cf_profiles (id) on delete cascade,
  data jsonb not null,
  deleted boolean not null default false,
  saved_at timestamptz not null,                    -- when this copy was the current one
  kind text not null default 'auto',                -- auto | before-delete | before-restore | conflict
  created_at timestamptz not null default now()
);
create index if not exists cf_versions_hero on public.cf_versions (hero_id, created_at desc);
create index if not exists cf_versions_day on public.cf_versions (created_at);
create index if not exists cf_versions_profile_day on public.cf_versions (profile_id, created_at);

create table if not exists public.cf_portraits (
  hash text primary key check (hash ~ '^[0-9a-f]{64}$'),
  data text not null check (char_length(data) <= 400000),
  created_at timestamptz not null default now()
);

create table if not exists public.cf_rate (
  minute timestamptz primary key,
  n integer not null default 0
);

-- Parties. A character is in at most one (hero_id is the key of cf_party_members).
create table if not exists public.cf_parties (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  created_by_profile uuid not null references public.cf_profiles (id) on delete cascade,
  created_by_hero text not null,                      -- the hero it was started with
  created_at timestamptz not null default now(),
  deleted_at timestamptz                              -- set when the last member leaves
);

create table if not exists public.cf_party_members (
  hero_id text primary key references public.cf_heroes (id) on delete cascade,
  party_id uuid not null references public.cf_parties (id) on delete cascade,
  profile_id uuid not null references public.cf_profiles (id) on delete cascade,
  joined_at timestamptz not null default now()
);
create index if not exists cf_party_members_party on public.cf_party_members (party_id, joined_at);

-- The party log. Phase 1 only writes created / joined / left lines (status
-- 'applied'); the other kinds and statuses are for sending things between
-- characters later.
create table if not exists public.cf_events (
  id bigserial primary key,
  party_id uuid not null references public.cf_parties (id) on delete cascade,
  from_hero text,
  to_hero text,
  kind text not null check (kind ~ '^[a-z][a-z-]{0,23}$'),
  payload jsonb not null default '{}'::jsonb check (octet_length(payload::text) <= 8192),
  status text not null default 'applied'
    check (status in ('pending', 'applied', 'declined', 'expired', 'undone')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists cf_events_party on public.cf_events (party_id, id);
create index if not exists cf_events_day on public.cf_events (created_at);

-- Close the tables to the website's key. Only the functions below can reach them.
alter table public.cf_profiles enable row level security;
alter table public.cf_heroes enable row level security;
alter table public.cf_versions enable row level security;
alter table public.cf_portraits enable row level security;
alter table public.cf_rate enable row level security;
alter table public.cf_parties enable row level security;
alter table public.cf_party_members enable row level security;
alter table public.cf_events enable row level security;
revoke all on public.cf_profiles, public.cf_heroes, public.cf_versions, public.cf_portraits,
  public.cf_rate, public.cf_parties, public.cf_party_members, public.cf_events
  from anon, authenticated, public;
revoke all on sequence public.cf_versions_id_seq, public.cf_events_id_seq from anon, authenticated, public;

-- Internal helpers ---------------------------------------------------------

create or replace function public.cf_limits() returns json
language sql immutable as $$
  select json_build_object('profiles', 100, 'heroes_per_profile', 30, 'portraits', 100,
                           'versions_per_day', 200, 'versions_per_profile_day', 60,
                           'saves_per_minute', 600,
                           'parties', 20, 'party_members', 8,
                           'events_per_day', 500, 'events_per_party_day', 100);
$$;

-- Count a write against the site-wide limit per minute.
create or replace function public.cf_tick() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare c integer;
begin
  insert into public.cf_rate as r (minute, n) values (date_trunc('minute', now()), 1)
  on conflict (minute) do update set n = r.n + 1
  returning n into c;
  if c > (public.cf_limits()->>'saves_per_minute')::int then
    raise exception 'cf:rate' using errcode = 'P0001';
  end if;
end $$;

-- The profile, if it exists and isn't deleted.
create or replace function public.cf_live(p_profile uuid) returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.cf_profiles where id = p_profile and deleted_at is null) then
    raise exception 'cf:no-profile' using errcode = 'P0001';
  end if;
  return p_profile;
end $$;

-- Add a copy to a character's history, unless today's allowance is used up: site-wide,
-- or for this profile (so one profile saving over and over can't use up everyone's).
create or replace function public.cf_keep(p_id text, p_profile uuid, p_data jsonb, p_deleted boolean,
                                          p_at timestamptz, p_kind text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (select count(*) from public.cf_versions where created_at > now() - interval '1 day')
     >= (public.cf_limits()->>'versions_per_day')::int then
    return;
  end if;
  if (select count(*) from public.cf_versions
       where profile_id = p_profile and created_at > now() - interval '1 day')
     >= (public.cf_limits()->>'versions_per_profile_day')::int then
    return;
  end if;
  insert into public.cf_versions (hero_id, profile_id, data, deleted, saved_at, kind)
  values (p_id, p_profile, p_data, p_deleted, p_at, p_kind);
end $$;

-- API: called by the website ----------------------------------------------

-- Every profile that isn't deleted, with how many characters it has.
create or replace function public.cf_profiles() returns json
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(json_agg(json_build_object('id', p.id, 'name', p.name, 'heroes',
           (select count(*) from public.cf_heroes h where h.profile_id = p.id and not h.deleted))
           order by lower(p.name)), '[]'::json)
    from public.cf_profiles p where p.deleted_at is null;
$$;

-- Profiles deleted in the last 30 days, which anyone can restore.
create or replace function public.cf_deleted_profiles() returns json
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(json_agg(json_build_object('id', p.id, 'name', p.name, 'deleted_at', p.deleted_at,
           'heroes', (select count(*) from public.cf_heroes h where h.profile_id = p.id and not h.deleted))
           order by p.deleted_at desc), '[]'::json)
    from public.cf_profiles p where p.deleted_at > now() - interval '30 days';
$$;

-- Make a profile. Fails if a profile already has this name.
create or replace function public.cf_add_profile(p_name text) returns json
language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.cf_profiles;
begin
  perform public.cf_tick();
  if exists (select 1 from public.cf_profiles where deleted_at is null and lower(btrim(name)) = lower(btrim(p_name))) then
    raise exception 'cf:name-taken' using errcode = 'P0001';
  end if;
  -- Deleted profiles count until they're gone for good, so making and deleting
  -- profiles over and over can't get past the cap.
  if (select count(*) from public.cf_profiles)
     >= (public.cf_limits()->>'profiles')::int then
    raise exception 'cf:full' using errcode = 'P0001';
  end if;
  insert into public.cf_profiles (name) values (btrim(p_name)) returning * into p;
  return json_build_object('id', p.id, 'name', p.name, 'heroes', 0);
end $$;

-- Delete a profile, with its characters. Restorable for 30 days.
create or replace function public.cf_delete_profile(p_profile uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.cf_tick();
  update public.cf_profiles set deleted_at = now() where id = public.cf_live(p_profile);
  return true;
end $$;

create or replace function public.cf_restore_profile(p_profile uuid) returns json
language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.cf_profiles;
begin
  perform public.cf_tick();
  select * into p from public.cf_profiles where id = p_profile and deleted_at is not null;
  if not found then raise exception 'cf:no-profile' using errcode = 'P0001'; end if;
  if exists (select 1 from public.cf_profiles where deleted_at is null and lower(btrim(name)) = lower(btrim(p.name))) then
    raise exception 'cf:name-taken' using errcode = 'P0001';
  end if;
  update public.cf_profiles set deleted_at = null where id = p_profile returning * into p;
  return json_build_object('id', p.id, 'name', p.name);
end $$;

-- Your profile's characters that changed after p_since (all when null), plus
-- whether the profile still exists. "now" is the cursor to pass next time.
create or replace function public.cf_pull(p_profile uuid, p_since timestamptz default null) returns json
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare p public.cf_profiles;
begin
  select * into p from public.cf_profiles where id = p_profile;
  return json_build_object(
    'now', now(),
    'profile', case when p.id is null then null
                    else json_build_object('id', p.id, 'name', p.name, 'deleted', p.deleted_at is not null) end,
    'heroes', coalesce((select json_agg(json_build_object('id', id, 'rev', rev, 'data', data,
                          'deleted', deleted, 'updated_at', updated_at))
                        from public.cf_heroes
                        where profile_id = p_profile and p.deleted_at is null
                          and (p_since is null or updated_at > p_since - interval '30 seconds')),
                       '[]'::json));
end $$;

-- Another profile's characters, to view.
create or replace function public.cf_profile_heroes(p_profile uuid) returns json
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.cf_live(p_profile);
  return coalesce((select json_agg(json_build_object('id', id, 'data', data, 'updated_at', updated_at)
                                   order by updated_at desc)
                     from public.cf_heroes where profile_id = p_profile and not deleted), '[]'::json);
end $$;

-- Save one of your characters. p_base_rev is the revision the edit started
-- from (0 for a new one). If it was saved from another device in between,
-- nothing is overwritten: this copy goes into the history as a conflict, and
-- the current copy comes back. A character that belongs to another profile
-- can't be saved.
create or replace function public.cf_save(
  p_profile uuid, p_id text, p_base_rev integer, p_data jsonb default null,
  p_deleted boolean default false, p_snapshot boolean default false
) returns json
language plpgsql security definer set search_path = public, pg_temp as $$
declare cur public.cf_heroes; r integer;
begin
  perform public.cf_live(p_profile);
  perform public.cf_tick();
  select * into cur from public.cf_heroes where id = p_id for update;
  if not found then
    if p_data is null then raise exception 'cf:no-data' using errcode = 'P0001'; end if;
    if (select count(*) from public.cf_heroes where profile_id = p_profile and not deleted)
       >= (public.cf_limits()->>'heroes_per_profile')::int then
      raise exception 'cf:full' using errcode = 'P0001';
    end if;
    insert into public.cf_heroes (id, profile_id, data, deleted)
    values (p_id, p_profile, p_data, coalesce(p_deleted, false));
    return json_build_object('ok', true, 'rev', 1);
  end if;
  if cur.profile_id <> p_profile then
    raise exception 'cf:not-yours' using errcode = 'P0001';
  end if;
  p_data := coalesce(p_data, cur.data);
  if cur.rev <> coalesce(p_base_rev, -1) then
    perform public.cf_keep(p_id, p_profile, p_data, coalesce(p_deleted, false), now(), 'conflict');
    return json_build_object('ok', false, 'conflict', true, 'rev', cur.rev, 'data', cur.data,
                             'deleted', cur.deleted, 'updated_at', cur.updated_at);
  end if;
  if cur.data is distinct from p_data or cur.deleted is distinct from coalesce(p_deleted, false) then
    if p_snapshot
       or (coalesce(p_deleted, false) and not cur.deleted)
       or not exists (select 1 from public.cf_versions
                      where hero_id = p_id and kind <> 'conflict'
                        and created_at > now() - interval '10 minutes') then
      perform public.cf_keep(p_id, p_profile, cur.data, cur.deleted, cur.updated_at,
              case when p_snapshot then 'before-restore'
                   when coalesce(p_deleted, false) and not cur.deleted then 'before-delete'
                   else 'auto' end);
    end if;
  end if;
  update public.cf_heroes
     set data = p_data, deleted = coalesce(p_deleted, false), rev = rev + 1, updated_at = now()
   where id = p_id
  returning rev into r;
  return json_build_object('ok', true, 'rev', r);
end $$;

-- A character's saved copies, newest first (without the data). Only for
-- characters in your profile.
create or replace function public.cf_history(p_profile uuid, p_id text) returns json
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.cf_live(p_profile);
  return coalesce((
    select json_agg(x order by x.saved_at desc) from (
      select v.id, v.saved_at, v.kind, v.deleted, v.data->>'name' as name, v.data->>'level' as level
        from public.cf_versions v
       where v.hero_id = p_id and v.profile_id = p_profile
       order by v.saved_at desc limit 200) x), '[]'::json);
end $$;

-- Characters deleted from your profile, newest first.
create or replace function public.cf_deleted_heroes(p_profile uuid) returns json
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.cf_live(p_profile);
  return coalesce((select json_agg(json_build_object('id', id, 'name', data->>'name', 'at', updated_at)
                                   order by updated_at desc)
                     from public.cf_heroes where profile_id = p_profile and deleted), '[]'::json);
end $$;

-- One saved copy's data.
create or replace function public.cf_version(p_profile uuid, p_vid bigint) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare d jsonb;
begin
  perform public.cf_live(p_profile);
  select data into d from public.cf_versions where id = p_vid and profile_id = p_profile;
  if not found then raise exception 'cf:no-version' using errcode = 'P0001'; end if;
  return d;
end $$;

-- Store a portrait once; characters refer to it as "cfimg:<hash>".
create or replace function public.cf_put_portrait(p_hash text, p_data text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if encode(sha256(convert_to(p_data, 'UTF8')), 'hex') <> p_hash then
    raise exception 'cf:bad-hash' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.cf_portraits where hash = p_hash) then
    perform public.cf_tick();
    if (select count(*) from public.cf_portraits) >= (public.cf_limits()->>'portraits')::int then
      raise exception 'cf:full' using errcode = 'P0001';
    end if;
    insert into public.cf_portraits (hash, data) values (p_hash, p_data) on conflict do nothing;
  end if;
  return true;
end $$;

create or replace function public.cf_get_portraits(p_hashes text[]) returns json
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(json_object_agg(hash, data), '{}'::json)
    from public.cf_portraits where hash = any (p_hashes[1:50]);
$$;

-- Parties ------------------------------------------------------------------

-- The character, if it's in this (live) profile and not deleted.
create or replace function public.cf_own_hero(p_profile uuid, p_hero text) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.cf_live(p_profile);
  if not exists (select 1 from public.cf_heroes
                  where id = p_hero and profile_id = p_profile and not deleted) then
    raise exception 'cf:no-hero' using errcode = 'P0001';
  end if;
  return p_hero;
end $$;

-- Write a party log line, unless today's allowance is used up (site-wide, or for
-- this party). With p_strict the caller is told (cf:full); otherwise the line is
-- skipped and the action it records still happens.
create or replace function public.cf_event(p_party uuid, p_from text, p_to text, p_kind text,
                                           p_payload jsonb, p_status text, p_strict boolean)
returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare i bigint;
begin
  if (select count(*) from public.cf_events where created_at > now() - interval '1 day')
       >= (public.cf_limits()->>'events_per_day')::int
     or (select count(*) from public.cf_events
          where party_id = p_party and created_at > now() - interval '1 day')
       >= (public.cf_limits()->>'events_per_party_day')::int then
    if p_strict then raise exception 'cf:full' using errcode = 'P0001'; end if;
    return null;
  end if;
  insert into public.cf_events (party_id, from_hero, to_hero, kind, payload, status, resolved_at)
  values (p_party, p_from, p_to, p_kind, coalesce(p_payload, '{}'::jsonb), p_status,
          case when p_status = 'pending' then null else now() end)
  returning id into i;
  return i;
end $$;

-- The party a character is in, with its members (null when it's in none).
create or replace function public.cf_party_json(p_party uuid) returns json
language sql stable security definer set search_path = public, pg_temp as $$
  select json_build_object(
    'id', p.id, 'name', p.name, 'created_at', p.created_at,
    'creator_profile', p.created_by_profile, 'creator_hero', p.created_by_hero,
    'members', coalesce((
      select json_agg(json_build_object(
               'hero', m.hero_id, 'name', coalesce(nullif(btrim(h.data->>'name'), ''), 'An unnamed hero'),
               'level', h.data->'level', 'class', h.data->>'classId',
               'profile', pr.name, 'profile_id', m.profile_id, 'joined_at', m.joined_at)
             order by m.joined_at)
        from public.cf_party_members m
        join public.cf_heroes h on h.id = m.hero_id and not h.deleted
        join public.cf_profiles pr on pr.id = m.profile_id and pr.deleted_at is null
       where m.party_id = p.id), '[]'::json))
  from public.cf_parties p where p.id = p_party and p.deleted_at is null;
$$;

-- Start a party with one of your characters in it.
create or replace function public.cf_party_create(p_profile uuid, p_hero text, p_name text) returns json
language plpgsql security definer set search_path = public, pg_temp as $$
declare pid uuid;
begin
  perform public.cf_own_hero(p_profile, p_hero);
  perform public.cf_tick();
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 40 then
    raise exception 'cf:bad-name' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.cf_party_members where hero_id = p_hero) then
    raise exception 'cf:in-party' using errcode = 'P0001';
  end if;
  -- Parties left empty count until cf_prune() removes them, so making and
  -- leaving parties over and over can't get past the cap.
  if (select count(*) from public.cf_parties) >= (public.cf_limits()->>'parties')::int then
    raise exception 'cf:full' using errcode = 'P0001';
  end if;
  insert into public.cf_parties (name, created_by_profile, created_by_hero)
  values (btrim(p_name), p_profile, p_hero)
  returning id into pid;
  insert into public.cf_party_members (hero_id, party_id, profile_id) values (p_hero, pid, p_profile);
  perform public.cf_event(pid, p_hero, null, 'created', json_build_object('party', btrim(p_name))::jsonb, 'applied', false);
  return public.cf_party_json(pid);
end $$;

-- The party, locked, if it's open and p_profile started it.
create or replace function public.cf_my_party(p_profile uuid, p_party uuid) returns public.cf_parties
language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.cf_parties;
begin
  perform public.cf_live(p_profile);
  select * into p from public.cf_parties where id = p_party and deleted_at is null for update;
  if not found then raise exception 'cf:no-party' using errcode = 'P0001'; end if;
  if p.created_by_profile <> p_profile then raise exception 'cf:not-creator' using errcode = 'P0001'; end if;
  return p;
end $$;

-- Every hero, for the party's creator to add from: whose it is, and the party
-- it's in, if any.
create or replace function public.cf_party_heroes() returns json
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(json_agg(json_build_object(
           'hero', h.id, 'name', coalesce(nullif(btrim(h.data->>'name'), ''), 'An unnamed hero'),
           'level', h.data->'level', 'class', h.data->>'classId', 'profile', pr.name,
           'party', m.party_id, 'party_name', pa.name)
           order by lower(pr.name), lower(h.data->>'name')), '[]'::json)
    from public.cf_heroes h
    join public.cf_profiles pr on pr.id = h.profile_id and pr.deleted_at is null
    left join public.cf_party_members m on m.hero_id = h.id
    left join public.cf_parties pa on pa.id = m.party_id
   where not h.deleted;
$$;

-- The party's creator adds a hero (anyone's). Adding one already in this party
-- does nothing; one in another party is refused.
create or replace function public.cf_party_add(p_profile uuid, p_party uuid, p_hero text) returns json
language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.cf_parties; owner uuid; cur uuid;
begin
  p := public.cf_my_party(p_profile, p_party);   -- locked: adds go one at a time
  perform public.cf_tick();
  select h.profile_id into owner from public.cf_heroes h
    join public.cf_profiles pr on pr.id = h.profile_id and pr.deleted_at is null
   where h.id = p_hero and not h.deleted;
  if not found then raise exception 'cf:no-hero' using errcode = 'P0001'; end if;
  select party_id into cur from public.cf_party_members where hero_id = p_hero;
  if cur = p.id then return public.cf_party_json(p.id); end if;
  if cur is not null then raise exception 'cf:other-party' using errcode = 'P0001'; end if;
  if (select count(*) from public.cf_party_members where party_id = p.id)
     >= (public.cf_limits()->>'party_members')::int then
    raise exception 'cf:party-full' using errcode = 'P0001';
  end if;
  insert into public.cf_party_members (hero_id, party_id, profile_id) values (p_hero, p.id, owner);
  perform public.cf_event(p.id, p.created_by_hero, p_hero, 'added',
          json_build_object('by', (select name from public.cf_profiles where id = p_profile))::jsonb, 'applied', false);
  return public.cf_party_json(p.id);
end $$;

-- Close the party if nobody is left in it.
create or replace function public.cf_party_close_empty(p_party uuid) returns void
language sql security definer set search_path = public, pg_temp as $$
  update public.cf_parties set deleted_at = now()
   where id = p_party and deleted_at is null
     and not exists (select 1 from public.cf_party_members where party_id = p_party);
$$;

-- The party's creator takes a hero out (to undo a wrong add, say).
create or replace function public.cf_party_remove(p_profile uuid, p_party uuid, p_hero text) returns json
language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.cf_parties;
begin
  p := public.cf_my_party(p_profile, p_party);
  perform public.cf_tick();
  delete from public.cf_party_members where hero_id = p_hero and party_id = p.id;
  if not found then raise exception 'cf:not-member' using errcode = 'P0001'; end if;
  perform public.cf_event(p.id, p.created_by_hero, p_hero, 'removed',
          json_build_object('by', (select name from public.cf_profiles where id = p_profile))::jsonb, 'applied', false);
  perform public.cf_party_close_empty(p.id);
  return public.cf_party_json(p.id);
end $$;

-- Take your own hero out of its party. The last one out closes it.
create or replace function public.cf_party_leave(p_profile uuid, p_hero text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare pid uuid;
begin
  perform public.cf_own_hero(p_profile, p_hero);
  perform public.cf_tick();
  delete from public.cf_party_members where hero_id = p_hero and profile_id = p_profile
  returning party_id into pid;
  if pid is null then return false; end if;
  perform public.cf_event(pid, p_hero, null, 'left', '{}'::jsonb, 'applied', false);
  perform public.cf_party_close_empty(pid);
  return true;
end $$;

-- Your character's party and its members, or null.
create or replace function public.cf_party_members(p_profile uuid, p_hero text) returns json
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare pid uuid;
begin
  perform public.cf_own_hero(p_profile, p_hero);
  select party_id into pid from public.cf_party_members where hero_id = p_hero;
  return case when pid is null then null else public.cf_party_json(pid) end;
end $$;

-- The party log as your character sees it: lines after p_after (an event id),
-- oldest first, at most 200. Steals are for later phases; they're written so
-- that only the thief sees one, and the target only a caught attempt.
create or replace function public.cf_party_log(p_profile uuid, p_hero text, p_after bigint default 0)
returns json
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare pid uuid;
begin
  perform public.cf_own_hero(p_profile, p_hero);
  select party_id into pid from public.cf_party_members where hero_id = p_hero;
  if pid is null then return '[]'::json; end if;
  return coalesce((
    select json_agg(x order by x.id) from (
      select e.id, e.kind, e.status, e.created_at, e.from_hero, e.to_hero,
             coalesce(nullif(btrim(hf.data->>'name'), ''), case when e.from_hero is null then null else 'An unnamed hero' end) as from_name,
             coalesce(nullif(btrim(ht.data->>'name'), ''), case when e.to_hero is null then null else 'An unnamed hero' end) as to_name,
             e.payload
        from public.cf_events e
        left join public.cf_heroes hf on hf.id = e.from_hero
        left join public.cf_heroes ht on ht.id = e.to_hero
       where e.party_id = pid and e.id > coalesce(p_after, 0)
         and (e.kind <> 'steal'
              or e.from_hero = p_hero
              or (e.to_hero = p_hero and coalesce((e.payload->>'caught')::boolean, false)))
       order by e.id
       limit 200) x), '[]'::json);
end $$;

-- Maintenance: run by the database (scheduled below), never by the website --

-- Removes profiles deleted over 30 days ago (with their characters). Keeps
-- every copy from the last 30 days, then the newest per character per day up
-- to 180 days, then one per week. Clears old rate counters and portraits that
-- nothing refers to, party log lines older than 30 days, and parties closed
-- over 30 days ago.
create or replace function public.cf_prune() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.cf_profiles where deleted_at < now() - interval '30 days';
  delete from public.cf_versions v using (
    select id, row_number() over (
             partition by hero_id,
               case when created_at > now() - interval '180 days'
                    then date_trunc('day', created_at) else date_trunc('week', created_at) end
             order by created_at desc) as n
      from public.cf_versions where created_at < now() - interval '30 days') old
   where v.id = old.id and old.n > 1;
  delete from public.cf_rate where minute < now() - interval '1 hour';
  delete from public.cf_events where created_at < now() - interval '30 days';
  -- Parties closed (everyone left) over 30 days ago, once their log is gone.
  delete from public.cf_parties p
   where p.deleted_at < now() - interval '30 days'
     and not exists (select 1 from public.cf_party_members m where m.party_id = p.id);
  delete from public.cf_portraits p
   where p.created_at < now() - interval '1 day'
     and not exists (select 1 from public.cf_heroes h where h.data->'details'->>'portrait' = 'cfimg:' || p.hash)
     and not exists (select 1 from public.cf_versions v where v.data->'details'->>'portrait' = 'cfimg:' || p.hash);
end $$;

-- Who may call what.
revoke execute on function public.cf_tick(), public.cf_live(uuid), public.cf_prune(), public.cf_limits(),
  public.cf_keep(text, uuid, jsonb, boolean, timestamptz, text),
  public.cf_own_hero(uuid, text), public.cf_event(uuid, text, text, text, jsonb, text, boolean),
  public.cf_party_json(uuid), public.cf_my_party(uuid, uuid), public.cf_party_close_empty(uuid)
  from public, anon, authenticated;
grant execute on function
  public.cf_profiles(), public.cf_deleted_profiles(), public.cf_add_profile(text),
  public.cf_delete_profile(uuid), public.cf_restore_profile(uuid),
  public.cf_pull(uuid, timestamptz), public.cf_profile_heroes(uuid),
  public.cf_save(uuid, text, integer, jsonb, boolean, boolean),
  public.cf_history(uuid, text), public.cf_deleted_heroes(uuid), public.cf_version(uuid, bigint),
  public.cf_put_portrait(text, text), public.cf_get_portraits(text[]),
  public.cf_party_heroes(), public.cf_party_create(uuid, text, text),
  public.cf_party_add(uuid, uuid, text), public.cf_party_remove(uuid, uuid, text),
  public.cf_party_leave(uuid, text), public.cf_party_members(uuid, text),
  public.cf_party_log(uuid, text, bigint)
  to anon, authenticated;

-- Run cf_prune() every night at 03:17 UTC, if pg_cron is available (it is on
-- Supabase; turn it on under Database > Extensions if this step says it is not).
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'cf-prune';
  perform cron.schedule('cf-prune', '17 3 * * *', 'select public.cf_prune()');
exception when others then
  raise notice 'pg_cron is not available, so old copies will not be thinned out: %', sqlerrm;
end $$;
