#!/usr/bin/env bash
# Tests apps/sport-watch/supabase/time_tbc.sql and its rollback on a THROWAWAY local Postgres, with the reminders
# that hang off a fixture's date: one set while the time is not confirmed must follow the time once it is.
# Usage: PGURL=postgres://postgres@localhost:5432/postgres bash tooling/test-sport-watch.sh
set -uo pipefail
cd "$(dirname "$0")/.."
: "${PGURL:?set PGURL to a throwaway server}"
q=""; case "$PGURL" in *\?*) q="?${PGURL#*\?}" ;; esac
base="${PGURL%%\?*}"; base="${base%/*}"; DB="$base/sport_watch_test$q"
psql "$PGURL" -X -q -c "drop database if exists sport_watch_test" -c "create database sport_watch_test" || exit 1
admin() { psql "$DB" -X -q -v ON_ERROR_STOP=1 "$@"; }
S=apps/sport-watch/supabase

admin >/dev/null <<'SQL' || { echo "stand-ins failed"; exit 1; }
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists extensions;
create extension if not exists pgcrypto schema extensions;
create schema vault; create table vault.decrypted_secrets (name text, decrypted_secret text);
create schema cron;
create function cron.schedule(text, text, text) returns bigint language sql as $$ select 1::bigint $$;
grant usage on schema public to anon, authenticated, service_role;
SQL
# schema.sql already has the column, so the rollback takes it to the state before, as live was.
admin -f $S/schema.sql >/dev/null 2>&1 || { echo "schema.sql failed"; exit 1; }
admin -c "grant select on public.sport_events to anon" >/dev/null

pass=0; failed=0
val() { admin -At -c "$1"; }
anon() { psql "$DB" -X -q -At -c "set role anon; $1" 2>&1 | tail -1; }
check() { if [ "$3" = "$2" ]; then pass=$((pass+1)); else failed=$((failed+1)); echo "  FAIL: $1 (expected '$2', got '$3')"; fi; }
cols() { val "select count(*) from information_schema.columns where table_name = 'sport_events' and column_name = 'time_tbc'"; }

admin -f $S/time_tbc.down.sql >/dev/null || { echo "down failed"; exit 1; }
check "the rollback removes the column" 0 "$(cols)"
admin -c "insert into public.sport_events (id, sport, competition, home, away, event_date) values ('fiji', 'rugby', 'Test', 'Springboks', 'Fiji', '2099-09-17T14:00Z')" >/dev/null
admin -f $S/time_tbc.sql >/dev/null || { echo "up failed"; exit 1; }
check "a fixture already there has a confirmed time" f "$(val "select time_tbc from public.sport_events")"
admin -f $S/time_tbc.sql >/dev/null || { echo "second up failed"; exit 1; }
check "applying it twice is harmless" 1 "$(cols)"

admin -c "update public.sport_events set event_date = '2099-09-18T10:00Z', time_tbc = true" >/dev/null
check "a visitor can read it" t "$(anon "select time_tbc from public.sport_events")"
anon "update public.sport_events set time_tbc = false" >/dev/null
check "and cannot change it" t "$(val "select time_tbc from public.sport_events")"

# What send-sport-reminders asks for, with the fixture due soon.
DUE="select count(*) from public.sport_push_reminders r join public.sport_events e on e.id = r.event_id where not r.notified and not e.time_tbc and e.event_date >= now()"
check "a phone registers" t "$(anon "select public.push_register('https://push.example/1', 'p', 'a', 'phone-one-token')")"
check "and sets a reminder" t "$(anon "select public.push_set_reminder('phone-one-token', 'fiji', '2099-09-18T10:00Z', 'Springboks vs Fiji', 60)")"
check "it waits while the time is not confirmed" 0 "$(val "$DUE")"
admin -c "update public.sport_events set event_date = '2099-09-18T07:40Z', time_tbc = false" >/dev/null
check "it can go once the time is" 1 "$(val "$DUE")"
check "and has moved to it" t "$(val "select event_date = '2099-09-18T07:40Z' from public.sport_push_reminders")"

admin -f $S/time_tbc.down.sql >/dev/null || { echo "second down failed"; exit 1; }
check "the rollback keeps fixtures and reminders" "1 1" "$(val "select (select count(*) from public.sport_events) || ' ' || (select count(*) from public.sport_push_reminders)")"

echo "$pass passed, $failed failed"
[ "$failed" -eq 0 ]
