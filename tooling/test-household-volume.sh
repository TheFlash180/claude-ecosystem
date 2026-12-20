#!/usr/bin/env bash
# Tests the household volume guard (packages/shared/supabase/household_volume_guard.sql, foundation SI-03,
# option A) and its rollback on a THROWAWAY local Postgres, built from every app's copy of record with the
# live grants (as tooling/test-device-scope.sh does). Checks that, for calls made as `anon` or
# `authenticated` (the API), the row-size, rate and total-size limits refuse with a plain P0001 message,
# that the scheduled syncs (`service_role`) and the owner are never limited, that a row replaced by one that
# isn't bigger still goes through when storage is full, and that the API roles can't reach the guard.
# Usage: PGURL=postgres://postgres@localhost:5432/postgres bash tooling/test-household-volume.sh
set -uo pipefail
cd "$(dirname "$0")/.."
: "${PGURL:?set PGURL to a throwaway server}"
q=""; case "$PGURL" in *\?*) q="?${PGURL#*\?}" ;; esac
base="${PGURL%%\?*}"; base="${base%/*}"; DB="$base/household_volume_test$q"
psql "$PGURL" -X -q -c "drop database if exists household_volume_test" -c "create database household_volume_test" || exit 1
admin() { psql "$DB" -X -q -v ON_ERROR_STOP=1 "$@"; }

# Supabase stand-ins and every app's copy of record (same as tooling/test-api-write-grants.sh).
admin >/dev/null <<'SQL' || { echo "stand-ins failed"; exit 1; }
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create table auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
create schema if not exists extensions;
create extension if not exists pgcrypto schema extensions;
grant usage on schema extensions to anon, authenticated;
create publication supabase_realtime;
create schema vault; create table vault.decrypted_secrets (name text, decrypted_secret text);
create schema cron;
create function cron.schedule(text, text, text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.unschedule(text) returns boolean language sql as $$ select true $$;
create schema net;
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}',
  timeout_milliseconds int default 5000) returns bigint language sql as $$ select 1::bigint $$;
create table public.household_allowlist (email text primary key, owner_key text, display_name text);
SQL
awk '/^create or replace function public.is_household_member\(\)/,/^\$\$;/' packages/shared/supabase/household_access.sql | admin >/dev/null || { echo "helper failed"; exit 1; }
for f in apps/*/supabase/schema.sql; do
  admin -f "$f" >/dev/null 2>&1 || { echo "$f failed"; admin -f "$f" 2>&1 | grep -m3 ERROR; exit 1; }
done
# Baby Logger keeps its tables outside schema.sql; its push table is the one the guard covers.
admin -f apps/baby-logger/supabase/push.sql >/dev/null || { echo "baby-logger push.sql failed"; exit 1; }

# The live grants: definer RPCs callable by the API roles, tables read-only for them (EC-06).
TABLES=$(grep -o "'[a-z_]*'" packages/shared/supabase/api_write_grants.sql | tr -d "'")
admin >/dev/null <<SQL || { echo "grants failed"; exit 1; }
$(for t in $TABLES; do echo "grant all on public.$t to anon, authenticated, service_role;"; done)
grant usage on schema public to anon, authenticated, service_role;
grant execute on all functions in schema public to anon, authenticated;
SQL
admin -f packages/shared/supabase/api_write_grants.sql >/dev/null || { echo "api_write_grants failed"; exit 1; }

# As live: new tables get select for the API roles (default_privileges.sql), and Supabase's own default
# privileges make every new function executable by anon and authenticated. So the guard's revokes below
# are what keep the API roles out, and this test proves they do.
admin -f packages/shared/supabase/default_privileges.sql >/dev/null || { echo "default privileges failed"; exit 1; }
admin -c "alter default privileges for role postgres in schema public grant execute on functions to anon, authenticated" >/dev/null

admin -f packages/shared/supabase/household_volume_guard.sql >/dev/null || { echo "guard failed"; exit 1; }

pass=0; failed=0
# Runs SQL as an API role (anon by default); prints the result, or the error message itself.
as() { local out; out=$(psql "$DB" -X -q -At -c "set role ${2:-anon}; $1" 2>&1); if printf "%s\n" "$out" | grep -q "^ERROR:"; then printf "%s\n" "$out" | grep -m1 "^ERROR:"; else printf "%s\n" "$out" | tail -1; fi; }
val() { admin -At -c "$1"; }
check() { if [ "$3" = "$2" ]; then pass=$((pass+1)); else failed=$((failed+1)); echo "  FAIL: $1 (expected '$2', got '$3')"; fi; }
refused() { case "$3" in *"$2"*) pass=$((pass+1)) ;; *) failed=$((failed+1)); echo "  FAIL: $1 (expected a refusal with '$2', got '$3')" ;; esac; }
reset_window() { admin -c "truncate public.household_guard_window" >/dev/null; }

echo "1. Inside a definer RPC, the guard sees who called"
check "an anon call inside a definer function still reads role = anon" anon \
  "$(as "select current_setting('role')")"
admin >/dev/null <<'SQL'
create function public.zz_role_probe() returns text language sql security definer set search_path = '' as $$ select pg_catalog.current_setting('role', true) $$;
grant execute on function public.zz_role_probe() to anon, authenticated, service_role;
SQL
check "role seen from inside a security definer function (anon)" anon "$(as "select public.zz_role_probe()")"
check "role seen from inside a security definer function (service_role)" service_role "$(as "select public.zz_role_probe()" service_role)"
admin -c "drop function public.zz_role_probe()" >/dev/null

echo "2. Ordinary use goes through"
check "a visitor ticks a shopping-list item" t "$(as "select public.mealprep_tick('milk', 'Milk', false)")"
check "and it is saved" 1 "$(val "select count(*) from public.mealprep_ticks where item_key = 'milk'")"
check "a signed-in user ticks one too" t "$(as "select public.mealprep_tick('bread', 'Bread', false)" authenticated)"

echo "3. Row size"
refused "a 10,000-character label is refused" "too long" "$(as "select public.mealprep_tick('big', repeat('x', 10000), false)")"
check "and nothing was stored" 0 "$(val "select count(*) from public.mealprep_ticks where length(label) > 9000")"
check "the same label from a sync (service_role) is stored" t "$(as "insert into public.mealprep_ticks (item_key, label, checked, custom) values ('svc-big', repeat('x', 10000), false, true) returning true" service_role)"

echo "4. Rate: new rows per table in any 10 minutes"
reset_window
as "do \$\$ declare i int; begin for i in 1..300 loop perform public.mealprep_tick('item-' || i, 'item ' || i, false); end loop; end \$\$" >/dev/null
check "300 new items in a row go through" 300 "$(val "select count(*) from public.mealprep_ticks where label like 'item %'")"
refused "the 301st within 10 minutes is refused" "Lots of activity" "$(as "select public.mealprep_tick('one-more', 'one too many', false)")"
check "the owner (cron, migrations) isn't limited" t "$(admin -At -c "insert into public.mealprep_ticks (item_key, label, checked, custom) values ('owner-1', 'x', false, true) returning true")"
check "a sync (service_role) isn't limited" t "$(as "insert into public.mealprep_ticks (item_key, label, checked, custom) values ('svc-1', 'x', false, true) returning true" service_role)"
check "another table keeps its own count" 36 "$(P=$(as "select public.glovebox_save_person('guard-test-token-01', null, 'Person', '2027-06-01', array[30])"); echo ${#P})"
admin -c "update public.household_guard_window set window_start = now() - interval '11 minutes' where table_name = 'mealprep_ticks'" >/dev/null
check "after 10 minutes the count starts again" t "$(as "select public.mealprep_tick('next', 'next window', false)")"

BEFORE=$(val "select n from public.household_guard_window where table_name = 'mealprep_ticks'")
as "select public.mealprep_tick('item-1', 'item 1', true)" >/dev/null
check "ticking an existing item again doesn't count as a new row" "$BEFORE" "$(val "select n from public.household_guard_window where table_name = 'mealprep_ticks'")"
check "but the tick is saved" t "$(val "select checked from public.mealprep_ticks where item_key = 'item-1'")"

echo "5. Total size"
reset_window
admin -c "create or replace function public.household_volume_limit() returns bigint language sql immutable set search_path = '' as \$\$ select 0::bigint \$\$" >/dev/null
refused "a new row is refused once storage is full" "Storage is full" "$(as "select public.mealprep_tick('after-full', 'after full', false)")"
KEY=milk
check "ticking an existing item (a row that doesn't grow) still works" t "$(as "select public.mealprep_tick('$KEY', 'Milk', true)")"
check "and is saved" t "$(val "select checked from public.mealprep_ticks where item_key = '$KEY'")"
refused "but growing an existing row is refused" "Storage is full" "$(as "select public.mealprep_tick('$KEY', 'Milk, the big one from the corner shop', true)")"
check "a sync still writes when storage is full" t "$(as "insert into public.mealprep_ticks (item_key, label, checked, custom) values ('svc-2', 'x', false, true) returning true" service_role)"
admin -f packages/shared/supabase/household_volume_guard.sql >/dev/null
check "re-applying restores the 75 MB limit" 78643200 "$(val "select public.household_volume_limit()")"

echo "6. The API roles can't reach the guard"
refused "anon can't read the window table" "permission denied" "$(as "select count(*) from public.household_guard_window")"
refused "anon can't reset the count" "permission denied" "$(as "delete from public.household_guard_window")"
refused "anon can't call the guard's functions" "permission denied" "$(as "select public.household_volume_bytes()")"
refused "signed-in users can't either" "permission denied" "$(as "select public.household_volume_limit()" authenticated)"
check "every guarded table has both triggers" 38 "$(val "select count(*) from pg_trigger where tgname in ('household_guard', 'household_guard_new') and not tgisinternal")"
check "every guarded table exists in the copies of record" 19 "$(val "select count(*) from unnest(public.household_guarded_tables()) t where to_regclass('public.' || t) is not null")"

echo "7. Rollback, then apply again"
admin -f packages/shared/supabase/household_volume_guard.down.sql >/dev/null || { echo "rollback failed"; exit 1; }
check "the rollback removes the triggers" 0 "$(val "select count(*) from pg_trigger where tgname in ('household_guard', 'household_guard_new')")"
check "and the functions and the window table" 00 "$(val "select count(*) from pg_proc where proname like 'household\_%' and proname <> 'household_access'")$(val "select count(*) from pg_class where relname = 'household_guard_window'")" 
check "the apps write as before" t "$(as "select public.mealprep_tick('big-again', repeat('y', 10000), false)")"
admin -f packages/shared/supabase/household_volume_guard.sql >/dev/null && admin -f packages/shared/supabase/household_volume_guard.sql >/dev/null || { echo "re-apply failed"; exit 1; }
check "it applies again, twice without harm" 38 "$(val "select count(*) from pg_trigger where tgname in ('household_guard', 'household_guard_new')")"

psql "$PGURL" -X -q -c "drop database if exists household_volume_test" >/dev/null
echo
if [ "$failed" -eq 0 ]; then echo "HOUSEHOLD VOLUME GUARD: all $pass checks passed"; else echo "HOUSEHOLD VOLUME GUARD: $failed of $((pass+failed)) checks FAILED"; exit 1; fi
