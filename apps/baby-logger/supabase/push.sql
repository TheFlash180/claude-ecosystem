-- Baby Logger: "feed due" push subscriptions (December 2026).
-- Copy of record; applied as migration baby_logger_feed_push.
-- Rollback: push.down.sql. Test: tooling/test-baby-logger.sh.
--
-- One row per phone (device_token_hash), written only through the three
-- definer RPCs below, each of which requires a signed-in household member
-- (public.is_household_member(), packages/shared/supabase/household_access.sql).
-- The table has RLS and no policy, and the API roles hold no privilege on it,
-- so nobody reads another phone's push keys over the API. The sender
-- (send-baby-feed-reminders, service_role) reads it to decide who to tell.
--
-- The cron job and the Vault secret are set up once by hand (bottom of file).

create table if not exists public.baby_push_subs (
  id uuid primary key default gen_random_uuid(),
  device_token_hash text not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  every_minutes integer not null default 180 check (every_minutes between 60 and 360),
  -- Start of the feed (sitting) this phone was last reminded about, so each
  -- feed sends at most one push; logging the next feed re-arms it.
  last_feed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.baby_push_subs enable row level security;
-- default_privileges.sql gives new tables select for anon and authenticated;
-- push keys are not for the API at all.
revoke all on public.baby_push_subs from anon, authenticated;
grant all on public.baby_push_subs to service_role;

-- Turn reminders on, or change the gap, for this phone. A browser that
-- rotated its subscription brings a new endpoint; a phone whose app storage
-- was cleared brings a new token for an old endpoint. Either way exactly one
-- row is left for the phone, so nobody gets the same push twice.
create or replace function public.baby_push_save(
  p_token text, p_endpoint text, p_p256dh text, p_auth text, p_every_minutes integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_hash text;
begin
  if not public.is_household_member() then
    raise exception 'Only the household can turn on feed reminders.' using errcode = '42501';
  end if;
  if length(coalesce(p_token, '')) < 16 or length(coalesce(p_endpoint, '')) < 8
     or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = ''
     or p_every_minutes is null or p_every_minutes not between 60 and 360 then
    return false;
  end if;
  v_hash := encode(pg_catalog.sha256(convert_to(p_token, 'utf8')), 'hex');
  delete from public.baby_push_subs where endpoint = p_endpoint and device_token_hash <> v_hash;
  insert into public.baby_push_subs (device_token_hash, user_id, endpoint, p256dh, auth, every_minutes)
  values (v_hash, auth.uid(), p_endpoint, p_p256dh, p_auth, p_every_minutes)
  on conflict (device_token_hash) do update set
    user_id = excluded.user_id, endpoint = excluded.endpoint, p256dh = excluded.p256dh,
    auth = excluded.auth, every_minutes = excluded.every_minutes, updated_at = now();
  return true;
end $$;

-- This phone's gap in minutes, or null when its reminders are off.
create or replace function public.baby_push_get(p_token text)
returns integer language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_household_member() then
    raise exception 'Only the household can see feed reminders.' using errcode = '42501';
  end if;
  if length(coalesce(p_token, '')) < 16 then return null; end if;
  return (select every_minutes from public.baby_push_subs
           where device_token_hash = encode(pg_catalog.sha256(convert_to(p_token, 'utf8')), 'hex'));
end $$;

-- Turn this phone's reminders off. Only its own row: the token is the proof.
create or replace function public.baby_push_remove(p_token text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_household_member() then
    raise exception 'Only the household can turn off feed reminders.' using errcode = '42501';
  end if;
  if length(coalesce(p_token, '')) < 16 then return false; end if;
  delete from public.baby_push_subs
   where device_token_hash = encode(pg_catalog.sha256(convert_to(p_token, 'utf8')), 'hex');
  return true;
end $$;

revoke execute on function public.baby_push_save(text, text, text, text, integer),
  public.baby_push_get(text), public.baby_push_remove(text) from public, anon;
grant execute on function public.baby_push_save(text, text, text, text, integer),
  public.baby_push_get(text), public.baby_push_remove(text) to authenticated;

-- The VAPID private key lives in Vault; service role only. Created once by hand:
--   select vault.create_secret('<key>', 'baby_vapid_private_key', 'Baby Logger VAPID');
create or replace function public.get_baby_vapid_private_key()
returns text language sql security definer set search_path = '' as
$$ select decrypted_secret from vault.decrypted_secrets where name = 'baby_vapid_private_key' limit 1 $$;
revoke all on function public.get_baby_vapid_private_key() from public, anon, authenticated;
grant execute on function public.get_baby_vapid_private_key() to service_role;

-- ---------------------------------------------------------------- cron
-- Scheduled once by hand, not by running this file (CLAUDE.md):
-- select cron.schedule(
--   'baby-feed-reminders',
--   '*/10 * * * *',
--   $$
--   SELECT net.http_post(
--     url := 'https://objkdeagyltvgcuxsnxu.supabase.co/functions/v1/send-baby-feed-reminders',
--     headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
--     body := '{}'::jsonb
--   ) AS request_id;
--   $$
-- );
