-- Character Forge online sync: run this once in your Supabase project's SQL editor.
-- Running it again is safe; it updates the functions and leaves your data alone.
--
-- How access works
-- * The website only holds the public "anon" key, which anyone can read. So the
--   tables are closed to it: it can only call the cf_* functions below.
-- * Every function needs the group code. The database stores only a SHA-256 of
--   the code, so the code itself is never saved anywhere but in players' links.
-- * Only you can start a group, here in the SQL editor:  select cf_new_group();
--   The website can join a group, never create one, so nobody without a code
--   can write anything at all.
-- * Each group has caps (see cf_limits below), so one member can't fill the
--   free tier: 200 heroes, 64 KB a hero, 300 portraits, 1,000 history copies
--   a day and 240 saves a minute.
-- * Saves never erase history. Each hero has one current copy; before it is
--   overwritten, the old copy goes into cf_versions (at most one per 10 minutes
--   of editing, and always before a delete or a restore). Nobody using the site
--   can remove versions; only cf_prune(), run by the database itself, thins
--   out old ones.

-- Tables -------------------------------------------------------------------

create table if not exists public.cf_groups (
  id text primary key,                              -- sha256(group code), hex
  created_at timestamptz not null default now()
);

create table if not exists public.cf_profiles (
  id uuid primary key default gen_random_uuid(),
  group_id text not null references public.cf_groups (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  created_at timestamptz not null default now()
);
create unique index if not exists cf_profiles_name on public.cf_profiles (group_id, lower(btrim(name)));

create table if not exists public.cf_heroes (
  group_id text not null references public.cf_groups (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 64),
  rev integer not null default 1,
  data jsonb not null check (octet_length(data::text) <= 65536),
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (group_id, id)
);
create index if not exists cf_heroes_updated on public.cf_heroes (group_id, updated_at);

create table if not exists public.cf_versions (
  id bigserial primary key,
  group_id text not null references public.cf_groups (id) on delete cascade,
  hero_id text not null,
  data jsonb not null,
  deleted boolean not null default false,
  saved_at timestamptz not null,                    -- when this copy was the current one
  saved_by uuid,
  kind text not null default 'auto',                -- auto | before-delete | before-restore | conflict
  created_at timestamptz not null default now()
);
create index if not exists cf_versions_hero on public.cf_versions (group_id, hero_id, created_at desc);

create table if not exists public.cf_portraits (
  group_id text not null references public.cf_groups (id) on delete cascade,
  hash text not null check (hash ~ '^[0-9a-f]{64}$'),
  data text not null check (char_length(data) <= 400000),
  created_at timestamptz not null default now(),
  primary key (group_id, hash)
);

create table if not exists public.cf_rate (
  group_id text not null,
  minute timestamptz not null,
  n integer not null default 0,
  primary key (group_id, minute)
);

-- Close the tables to the website's key. Only the functions below can reach them.
alter table public.cf_groups enable row level security;
alter table public.cf_profiles enable row level security;
alter table public.cf_heroes enable row level security;
alter table public.cf_versions enable row level security;
alter table public.cf_portraits enable row level security;
alter table public.cf_rate enable row level security;
revoke all on public.cf_groups, public.cf_profiles, public.cf_heroes, public.cf_versions,
  public.cf_portraits, public.cf_rate from anon, authenticated, public;
revoke all on sequence public.cf_versions_id_seq from anon, authenticated, public;

-- Internal helpers ---------------------------------------------------------

-- The caps, in one place.
create or replace function public.cf_limits() returns json
language sql immutable as $$
  select json_build_object('heroes', 200, 'portraits', 300, 'versions_per_day', 1000,
                           'saves_per_minute', 240, 'hero_bytes', 65536, 'portrait_chars', 400000);
$$;

-- Add a copy to a hero's history, unless the group has used today's allowance.
create or replace function public.cf_keep(p_gid text, p_id text, p_data jsonb, p_deleted boolean,
                                          p_at timestamptz, p_by uuid, p_kind text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (select count(*) from public.cf_versions
       where group_id = p_gid and created_at > now() - interval '1 day')
     >= (public.cf_limits()->>'versions_per_day')::int then
    return;
  end if;
  insert into public.cf_versions (group_id, hero_id, data, deleted, saved_at, saved_by, kind)
  values (p_gid, p_id, p_data, p_deleted, p_at, p_by, p_kind);
end $$;

-- The group's id for a code, or an error if the code is malformed.
create or replace function public.cf_gid(p_code text) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if p_code is null or char_length(p_code) < 12 or char_length(p_code) > 100 then
    raise exception 'cf:bad-code' using errcode = 'P0001';
  end if;
  return encode(sha256(convert_to(lower(btrim(p_code)), 'UTF8')), 'hex');
end $$;

-- The group's id, or an error if no group has this code.
create or replace function public.cf_group(p_code text) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare g text := public.cf_gid(p_code);
begin
  if not exists (select 1 from public.cf_groups where id = g) then
    raise exception 'cf:no-group' using errcode = 'P0001';
  end if;
  return g;
end $$;

-- Count a write against the group's limit of 120 a minute.
create or replace function public.cf_tick(p_gid text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare c integer;
begin
  insert into public.cf_rate as r (group_id, minute, n)
  values (p_gid, date_trunc('minute', now()), 1)
  on conflict (group_id, minute) do update set n = r.n + 1
  returning n into c;
  if c > (public.cf_limits()->>'saves_per_minute')::int then
    raise exception 'cf:rate' using errcode = 'P0001';
  end if;
end $$;

-- API: called by the website ----------------------------------------------

-- API: run by you in the SQL editor -----------------------------------------

-- Start a new group and return its code. Share the invite link the site shows
-- after you join with this code.  select cf_new_group();
create or replace function public.cf_new_group() returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare code text := ''; abc text := 'abcdefghjkmnpqrstuvwxyz23456789'; i int;
begin
  for i in 1..16 loop
    code := code || substr(abc, 1 + floor(random() * length(abc))::int, 1);
    if i % 4 = 0 and i < 16 then code := code || '-'; end if;
  end loop;
  insert into public.cf_groups (id) values (public.cf_gid(code));
  return code;
end $$;

-- Does a group with this code exist?
create or replace function public.cf_check_group(p_code text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.cf_groups where id = public.cf_gid(p_code));
$$;

-- Add a player profile, or return the one that already has this name.
create or replace function public.cf_add_profile(p_code text, p_name text) returns json
language plpgsql security definer set search_path = public, pg_temp as $$
declare g text := public.cf_group(p_code); p public.cf_profiles;
begin
  perform public.cf_tick(g);
  select * into p from public.cf_profiles where group_id = g and lower(btrim(name)) = lower(btrim(p_name));
  if not found then
    insert into public.cf_profiles (group_id, name) values (g, btrim(p_name)) returning * into p;
  end if;
  return json_build_object('id', p.id, 'name', p.name);
end $$;

-- Everything that changed after p_since (all of it when p_since is null), plus
-- every profile. "now" is the cursor to pass next time.
create or replace function public.cf_pull(p_code text, p_since timestamptz default null) returns json
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare g text := public.cf_group(p_code);
begin
  return json_build_object(
    'now', now(),
    'profiles', coalesce((select json_agg(json_build_object('id', id, 'name', name) order by created_at)
                          from public.cf_profiles where group_id = g), '[]'::json),
    'heroes', coalesce((select json_agg(json_build_object('id', id, 'rev', rev, 'data', data,
                          'deleted', deleted, 'updated_at', updated_at, 'updated_by', updated_by))
                        from public.cf_heroes
                        where group_id = g and (p_since is null or updated_at > p_since - interval '30 seconds')),
                       '[]'::json));
end $$;

-- Save a hero. p_base_rev is the revision the edit started from (0 for a new
-- hero). If someone else saved in between, nothing is overwritten: this copy
-- goes into the history as a conflict, and the current copy comes back.
create or replace function public.cf_save(
  p_code text, p_id text, p_base_rev integer, p_data jsonb default null,
  p_deleted boolean default false, p_by uuid default null, p_snapshot boolean default false
) returns json
language plpgsql security definer set search_path = public, pg_temp as $$
declare g text := public.cf_group(p_code); cur public.cf_heroes; r integer;
begin
  perform public.cf_tick(g);
  select * into cur from public.cf_heroes where group_id = g and id = p_id for update;
  if not found then
    if p_data is null then raise exception 'cf:no-data' using errcode = 'P0001'; end if;
    if (select count(*) from public.cf_heroes where group_id = g)
       >= (public.cf_limits()->>'heroes')::int then
      raise exception 'cf:full' using errcode = 'P0001';
    end if;
    insert into public.cf_heroes (group_id, id, data, deleted, updated_by)
    values (g, p_id, p_data, coalesce(p_deleted, false), p_by);
    return json_build_object('ok', true, 'rev', 1);
  end if;
  p_data := coalesce(p_data, cur.data);
  if cur.rev <> coalesce(p_base_rev, -1) then
    perform public.cf_keep(g, p_id, p_data, coalesce(p_deleted, false), now(), p_by, 'conflict');
    return json_build_object('ok', false, 'conflict', true, 'rev', cur.rev, 'data', cur.data,
                             'deleted', cur.deleted, 'updated_at', cur.updated_at);
  end if;
  if cur.data is distinct from p_data or cur.deleted is distinct from coalesce(p_deleted, false) then
    if p_snapshot
       or (coalesce(p_deleted, false) and not cur.deleted)
       or not exists (select 1 from public.cf_versions
                      where group_id = g and hero_id = p_id and kind <> 'conflict'
                        and created_at > now() - interval '10 minutes') then
      perform public.cf_keep(g, p_id, cur.data, cur.deleted, cur.updated_at, cur.updated_by,
              case when p_snapshot then 'before-restore'
                   when coalesce(p_deleted, false) and not cur.deleted then 'before-delete'
                   else 'auto' end);
    end if;
  end if;
  update public.cf_heroes
     set data = p_data, deleted = coalesce(p_deleted, false), rev = rev + 1,
         updated_at = now(), updated_by = p_by
   where group_id = g and id = p_id
  returning rev into r;
  return json_build_object('ok', true, 'rev', r);
end $$;

-- A hero's saved versions, newest first (without the data).
create or replace function public.cf_history(p_code text, p_id text) returns json
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare g text := public.cf_group(p_code);
begin
  return coalesce((
    select json_agg(x order by x.saved_at desc) from (
      select v.id, v.saved_at, v.kind, v.deleted, p.name as by,
             v.data->>'name' as name, v.data->>'level' as level
        from public.cf_versions v left join public.cf_profiles p on p.id = v.saved_by
       where v.group_id = g and v.hero_id = p_id
       order by v.saved_at desc limit 200) x), '[]'::json);
end $$;

-- One saved version's data.
create or replace function public.cf_version(p_code text, p_vid bigint) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare g text := public.cf_group(p_code); d jsonb;
begin
  select data into d from public.cf_versions where group_id = g and id = p_vid;
  if not found then raise exception 'cf:no-version' using errcode = 'P0001'; end if;
  return d;
end $$;

-- Store a portrait once; heroes refer to it as "cfimg:<hash>".
create or replace function public.cf_put_portrait(p_code text, p_hash text, p_data text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare g text := public.cf_group(p_code);
begin
  if encode(sha256(convert_to(p_data, 'UTF8')), 'hex') <> p_hash then
    raise exception 'cf:bad-hash' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.cf_portraits where group_id = g and hash = p_hash) then
    perform public.cf_tick(g);
    if (select count(*) from public.cf_portraits where group_id = g)
       >= (public.cf_limits()->>'portraits')::int then
      raise exception 'cf:full' using errcode = 'P0001';
    end if;
    insert into public.cf_portraits (group_id, hash, data) values (g, p_hash, p_data)
    on conflict do nothing;
  end if;
  return true;
end $$;

create or replace function public.cf_get_portraits(p_code text, p_hashes text[]) returns json
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare g text := public.cf_group(p_code);
begin
  return coalesce((select json_object_agg(hash, data) from public.cf_portraits
                    where group_id = g and hash = any (p_hashes[1:50])), '{}'::json);
end $$;

-- Maintenance: run by the database (scheduled below), never by the website --

-- Keep every version from the last 30 days, then the newest one per hero per
-- day up to 180 days, then one per week. Also clears old rate counters and
-- portraits nothing refers to.
create or replace function public.cf_prune() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.cf_versions v using (
    select id, row_number() over (
             partition by group_id, hero_id,
               case when created_at > now() - interval '180 days'
                    then date_trunc('day', created_at) else date_trunc('week', created_at) end
             order by created_at desc) as n
      from public.cf_versions where created_at < now() - interval '30 days') old
   where v.id = old.id and old.n > 1;
  delete from public.cf_rate where minute < now() - interval '1 hour';
  delete from public.cf_portraits p
   where p.created_at < now() - interval '1 day'
     and not exists (select 1 from public.cf_heroes h
                      where h.group_id = p.group_id and h.data->'details'->>'portrait' = 'cfimg:' || p.hash)
     and not exists (select 1 from public.cf_versions v
                      where v.group_id = p.group_id and v.data->'details'->>'portrait' = 'cfimg:' || p.hash);
end $$;

-- Who may call what.
drop function if exists public.cf_create_group(text);
revoke execute on function public.cf_gid(text), public.cf_group(text), public.cf_tick(text),
  public.cf_prune(), public.cf_new_group(), public.cf_limits(),
  public.cf_keep(text, text, jsonb, boolean, timestamptz, uuid, text)
  from public, anon, authenticated;
grant execute on function
  public.cf_check_group(text), public.cf_add_profile(text, text),
  public.cf_pull(text, timestamptz), public.cf_save(text, text, integer, jsonb, boolean, uuid, boolean),
  public.cf_history(text, text), public.cf_version(text, bigint),
  public.cf_put_portrait(text, text, text), public.cf_get_portraits(text, text[])
  to anon, authenticated;

-- Run cf_prune() every night at 03:17 UTC, if pg_cron is available (it is on
-- Supabase; turn it on under Database > Extensions if this step says it is not).
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'cf-prune';
  perform cron.schedule('cf-prune', '17 3 * * *', 'select public.cf_prune()');
exception when others then
  raise notice 'pg_cron is not available, so old versions will not be thinned out: %', sqlerrm;
end $$;
