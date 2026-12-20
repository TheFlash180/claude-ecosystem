-- Household volume guard (foundation shared-infrastructure item SI-03, option A, decided by Rickus on
-- 29 Nov 2026). Rollback: household_volume_guard.down.sql. Test: tooling/test-household-volume.sh.
--
-- Why: the household apps write through public, anon-executable definer RPCs, most keyed on a device token
-- the caller chooses, and Meal Prep's shared list and recipe editor on no token at all. Nothing bounded how
-- much they could store in total. On the Free plan a full database goes read-only for every app in this
-- project, Cre-Grow and Pocket Arcade included (their own tables are already guarded: CG-01, PA-01).
--
-- What it does, only for calls made through the API as `anon` or `authenticated` (the `role` setting
-- PostgREST sets for the request, which stays the same inside definer functions). The scheduled syncs
-- (`service_role`), pg_cron and migrations are never limited, so the feeds keep working whatever happens.
--   1. Size: no new rows once the guarded tables together pass 75 MB (they held about 2.7 MB on 29 Nov 2026).
--   2. Rate: at most N new rows per table in any 10 minutes, site-wide (see household_guard_cap; far above
--      real use, which is a few rows a week). This also bounds Price Watch's products, each of which the
--      daily sync then fetches from the shops.
--   3. Row size: no row bigger than its table's maximum, which bounds the free-text labels, names and push
--      keys the RPCs don't check.
-- Refusals raise SQLSTATE P0001 with a plain message. Reading, deleting and every existing row are untouched.

create table if not exists public.household_guard_window (
  table_name text primary key,
  window_start timestamptz not null default now(),
  n integer not null default 0
);
alter table public.household_guard_window enable row level security;
revoke all on public.household_guard_window from anon, authenticated;

-- The tables the public RPCs write (claude-ecosystem copy of record, 29 Nov 2026). Admin-only tables
-- (marvel_titles, sport_events, sport_categories) need the admin password and are written by the syncs.
-- baby_push_subs (Dec 2026) is written by household members only, through baby_push_save; guarded all the same.
create or replace function public.household_guarded_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    'dashboard_push_subs',
    'glovebox_push_subs', 'glovebox_people', 'glovebox_vehicles',
    'marvel_push_subs', 'marvel_push_reminders', 'marvel_watched',
    'mealprep_recipes', 'mealprep_cook_list', 'mealprep_ticks', 'mealprep_push_subs',
    'pricewatch_products', 'pricewatch_prices', 'pricewatch_tracks', 'pricewatch_links', 'pricewatch_push_subs',
    'sport_push_subs', 'sport_push_reminders',
    'baby_push_subs'
  ]
$$;

create or replace function public.household_volume_limit() returns bigint
language sql immutable set search_path = '' as $$ select 75::bigint * 1024 * 1024 $$;

-- New rows a table may take from the public in any 10 minutes, and its largest row in bytes.
create or replace function public.household_guard_cap(p_table text, out max_new integer, out max_bytes integer)
language sql immutable set search_path = '' as $$
  select case
           when p_table like '%\_push\_subs' then 20
           when p_table in ('glovebox_people', 'glovebox_vehicles', 'pricewatch_products', 'pricewatch_tracks') then 20
           when p_table = 'mealprep_recipes' then 30
           when p_table in ('pricewatch_prices', 'pricewatch_links') then 50
           when p_table = 'mealprep_cook_list' then 100
           else 300 end,
         case
           when p_table = 'mealprep_recipes' then 65536
           when p_table like '%\_push\_subs' then 4096
           else 8192 end
$$;

create or replace function public.household_volume_bytes() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(pg_catalog.pg_total_relation_size(c.oid)), 0)::bigint
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and c.relname = any (public.household_guarded_tables())
$$;

-- Before a row is written (insert or update): its size, and whether an update makes it bigger while
-- storage is full.
create or replace function public.household_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_caller text := pg_catalog.current_setting('role', true);
begin
  -- Only the public API is limited; syncs, cron and migrations go through.
  if v_caller is null or v_caller not in ('anon', 'authenticated') then
    return new;
  end if;
  if pg_catalog.pg_column_size(new) > (public.household_guard_cap(tg_table_name)).max_bytes then
    raise exception 'That is too long to save. Please shorten it.' using errcode = 'P0001';
  end if;
  -- Replacing a row with one that isn't bigger never makes the database grow.
  if tg_op = 'UPDATE' and pg_catalog.pg_column_size(new) > pg_catalog.pg_column_size(old)
     and public.household_volume_bytes() > public.household_volume_limit() then
    raise exception 'Storage is full right now. Please try again later.' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- After a row is really added. An upsert that ends as an update (insert ... on conflict do update) never
-- gets here, so ticking an existing item neither counts nor is refused. Raising here undoes the insert.
create or replace function public.household_guard_new() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_caller text := pg_catalog.current_setting('role', true);
  v_n integer;
begin
  if v_caller is null or v_caller not in ('anon', 'authenticated') then
    return null;
  end if;
  insert into public.household_guard_window as w (table_name, window_start, n)
  values (tg_table_name, now(), 1)
  on conflict (table_name) do update
    set window_start = case when w.window_start < now() - interval '10 minutes' then now() else w.window_start end,
        n = case when w.window_start < now() - interval '10 minutes' then 1 else w.n + 1 end
  returning n into v_n;
  if v_n > (public.household_guard_cap(tg_table_name)).max_new then
    raise exception 'Lots of activity right now. Please try again in a few minutes.' using errcode = 'P0001';
  end if;
  if public.household_volume_bytes() > public.household_volume_limit() then
    raise exception 'Storage is full right now. Please try again later.' using errcode = 'P0001';
  end if;
  return null;
end $$;

do $$
declare
  t text;
begin
  foreach t in array public.household_guarded_tables() loop
    execute format('drop trigger if exists household_guard on public.%I', t);
    execute format('create trigger household_guard before insert or update on public.%I for each row execute function public.household_guard()', t);
    execute format('drop trigger if exists household_guard_new on public.%I', t);
    execute format('create trigger household_guard_new after insert on public.%I for each row execute function public.household_guard_new()', t);
  end loop;
end $$;

revoke execute on function public.household_guarded_tables(), public.household_volume_limit(),
  public.household_guard_cap(text), public.household_volume_bytes(), public.household_guard(),
  public.household_guard_new() from public, anon, authenticated;
