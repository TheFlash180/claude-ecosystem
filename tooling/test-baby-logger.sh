#!/usr/bin/env bash
# Tests Baby Logger's December 2026 schema changes and their rollbacks on a THROWAWAY local Postgres:
#   apps/baby-logger/supabase/nappy_colour.sql  poo colour on a nappy (+ .down.sql)
#   apps/baby-logger/supabase/push.sql          "feed due" push subscriptions (+ .down.sql)
#   apps/baby-logger/supabase/nudge.sql         "nothing logged today", once a day (+ .down.sql)
# Builds the Baby Logger tables from their copy of record with household_access.sql applied, as live.
# Users: H1, H2 = household; X = another signed-in user (e.g. a Cre-Grow login); anon.
# Usage: PGURL=postgres://postgres@localhost:5432/postgres bash tooling/test-baby-logger.sh
set -uo pipefail
cd "$(dirname "$0")/.."
: "${PGURL:?set PGURL to a throwaway server}"
q=""; case "$PGURL" in *\?*) q="?${PGURL#*\?}" ;; esac
base="${PGURL%%\?*}"; base="${base%/*}"; DB="$base/baby_logger_test$q"
psql "$PGURL" -X -q -c "drop database if exists baby_logger_test" -c "create database baby_logger_test" || exit 1
admin() { psql "$DB" -X -q -v ON_ERROR_STOP=1 "$@"; }

H1=11111111-1111-4111-8111-111111111111; H2=22222222-2222-4222-8222-222222222222; X=33333333-3333-4333-8333-333333333333
BABY=44444444-4444-4444-8444-444444444444
T1=phone-one-token-0000000000000001; T2=phone-two-token-0000000000000002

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
grant usage on schema public to anon, authenticated, service_role;
create table public.household_allowlist (email text primary key, owner_key text, display_name text);
alter table public.household_allowlist enable row level security;
create table public.profiles (id uuid primary key references auth.users(id) on delete cascade, display_name text, owner_key text);
SQL
awk '/^create or replace function public.is_household_member\(\)/,/^\$\$;/' packages/shared/supabase/household_access.sql | admin >/dev/null || { echo "helper failed"; exit 1; }
admin -f apps/baby-logger/supabase-migration.sql >/dev/null 2>&1 || { echo "baby-logger schema failed"; exit 1; }
# household_access.sql also covers Workout Plan's tables, so they must exist for it to apply.
admin -f apps/workout-plan/supabase/schema.sql >/dev/null 2>&1 || { echo "workout-plan schema failed"; exit 1; }
admin -f packages/shared/supabase/household_access.sql >/dev/null 2>&1 || { echo "household_access failed"; admin -f packages/shared/supabase/household_access.sql 2>&1 | grep -m3 ERROR; exit 1; }
# As live: new tables get select for the API roles, new functions are executable by them.
admin -f packages/shared/supabase/default_privileges.sql >/dev/null || { echo "default privileges failed"; exit 1; }
admin -c "alter default privileges for role postgres in schema public grant execute on functions to anon, authenticated" >/dev/null
admin >/dev/null <<SQL || { echo "seed failed"; exit 1; }
insert into auth.users (id, email) values ('$H1','parent.one@example.com'), ('$H2','parent.two@example.com'), ('$X','someone.else@example.com');
insert into public.household_allowlist (email) values ('parent.one@example.com'), ('parent.two@example.com');
insert into public.babies (id, due_date, birth_date) values ('$BABY', '2026-12-20', '2026-12-18');
insert into public.nappy_events (baby_id, logged_by, nappy_type) values ('$BABY', '$H1', 'dirty');
SQL

pass=0; failed=0
# Runs SQL as a user; prints the result, or the error message itself.
as() { local who="$1" out; shift
  if [ "$who" = anon ]; then out=$(psql "$DB" -X -q -At -c "set role anon; $*" 2>&1)
  else out=$(psql "$DB" -X -q -At -c "set role authenticated; set request.jwt.claim.sub = '$who'; $*" 2>&1); fi
  if printf "%s\n" "$out" | grep -q "^ERROR:"; then printf "%s\n" "$out" | grep -m1 "^ERROR:"; else printf "%s\n" "$out" | tail -1; fi; }
val() { admin -At -c "$1"; }
check() { if [ "$3" = "$2" ]; then pass=$((pass+1)); else failed=$((failed+1)); echo "  FAIL: $1 (expected '$2', got '$3')"; fi; }
has() { case "$3" in *"$2"*) pass=$((pass+1)) ;; *) failed=$((failed+1)); echo "  FAIL: $1 (expected '$2' in '$3')" ;; esac; }
save() { echo "select public.baby_push_save('$1', '$2', 'p256dh-key', 'auth-key', $3)"; }

echo "1. Nappy colour"
admin -f apps/baby-logger/supabase/nappy_colour.sql >/dev/null || { echo "nappy_colour.sql failed"; exit 1; }
check "an existing nappy keeps no colour" "" "$(val "select colour from public.nappy_events")"
check "H1 logs a yellow dirty nappy" 1 "$(as "$H1" "insert into public.nappy_events (baby_id, logged_by, nappy_type, colour) values ('$BABY', '$H1', 'dirty', 'yellow') returning 1")"
check "H2 logs both with a colour" 1 "$(as "$H2" "insert into public.nappy_events (baby_id, logged_by, nappy_type, colour) values ('$BABY', '$H2', 'both', 'black') returning 1")"
has "a colour that isn't on the list is refused" "nappy_events_colour_check" "$(as "$H1" "insert into public.nappy_events (baby_id, logged_by, nappy_type, colour) values ('$BABY', '$H1', 'dirty', 'purple')")"
has "a wet nappy can't carry a colour" "nappy_events_colour_check" "$(as "$H1" "insert into public.nappy_events (baby_id, logged_by, nappy_type, colour) values ('$BABY', '$H1', 'wet', 'yellow')")"
check "H1 corrects a colour" 1 "$(as "$H1" "with x as (update public.nappy_events set colour = 'green' where colour = 'yellow' returning 1) select count(*) from x")"
check "a non-household login still sees no nappies" 0 "$(as "$X" "select count(*) from public.nappy_events")"
check "applying it twice is harmless" 1 "$(admin -f apps/baby-logger/supabase/nappy_colour.sql >/dev/null && val "select count(*) from pg_constraint where conname = 'nappy_events_colour_check'")"
admin -f apps/baby-logger/supabase/nappy_colour.down.sql >/dev/null || { echo "nappy_colour.down.sql failed"; exit 1; }
check "the rollback removes the column" 0 "$(val "select count(*) from information_schema.columns where table_name = 'nappy_events' and column_name = 'colour'")"
check "and keeps every nappy" 3 "$(val "select count(*) from public.nappy_events")"
admin -f apps/baby-logger/supabase/nappy_colour.sql >/dev/null || { echo "re-apply failed"; exit 1; }
check "it applies again after the rollback" 1 "$(val "select count(*) from information_schema.columns where table_name = 'nappy_events' and column_name = 'colour'")"

echo "2. Feed-due push subscriptions"
admin -f apps/baby-logger/supabase/push.sql >/dev/null || { echo "push.sql failed"; exit 1; }
check "H1 turns reminders on (every 3 hours)" t "$(as "$H1" "$(save $T1 https://push.example/one 180)")"
check "H1's phone reads its own gap" 180 "$(as "$H1" "select public.baby_push_get('$T1')")"
check "H2 turns them on for the other phone" t "$(as "$H2" "$(save $T2 https://push.example/two 150)")"
check "two phones, two rows" 2 "$(val "select count(*) from public.baby_push_subs")"
check "changing the gap updates the row, never adds one" t "$(as "$H1" "$(save $T1 https://push.example/one 240)")"
check "still two rows" "2 240" "$(val "select count(*) || ' ' || max(every_minutes) filter (where endpoint like '%one') from public.baby_push_subs")"
check "a rotated endpoint replaces the phone's row" t "$(as "$H1" "$(save $T1 https://push.example/one-b 240)")"
check "still one row for that phone" "1 https://push.example/one-b" "$(val "select count(*) || ' ' || max(endpoint) from public.baby_push_subs where endpoint like '%one%'")"
check "cleared storage (new token, old endpoint) leaves one row" t "$(as "$H1" "$(save phone-one-new-token-000000000001 https://push.example/one-b 240)")"
check "still two rows in all" 2 "$(val "select count(*) from public.baby_push_subs")"
check "a gap under an hour is refused" f "$(as "$H1" "$(save $T1 https://push.example/one-b 30)")"
check "a gap over six hours is refused" f "$(as "$H1" "$(save $T1 https://push.example/one-b 400)")"
check "a short token is refused" f "$(as "$H1" "$(save short https://push.example/x 180)")"
has "a non-household login can't turn reminders on" "Only the household" "$(as "$X" "$(save phone-x-token-00000000000000003 https://push.example/x 180)")"
has "a non-household login can't read a phone's gap" "Only the household" "$(as "$X" "select public.baby_push_get('$T2')")"
has "a non-household login can't remove a phone" "Only the household" "$(as "$X" "select public.baby_push_remove('$T2')")"
has "anon can't call the RPCs" "permission denied" "$(as anon "$(save phone-x-token-00000000000000003 https://push.example/x 180)")"
has "anon can't read the table" "permission denied" "$(as anon "select count(*) from public.baby_push_subs")"
has "household members can't read the table directly either" "permission denied" "$(as "$H1" "select count(*) from public.baby_push_subs")"
has "nor write it directly" "permission denied" "$(as "$H1" "delete from public.baby_push_subs")"
has "only service_role reads the VAPID key" "permission denied" "$(as "$H1" "select public.get_baby_vapid_private_key()")"
check "removing with one phone's token leaves the other" "t 1" "$(as "$H2" "select public.baby_push_remove('$T2')") $(val "select count(*) from public.baby_push_subs")"
check "that phone now reads as off" "" "$(as "$H2" "select public.baby_push_get('$T2')")"
admin -f apps/baby-logger/supabase/push.sql >/dev/null || { echo "push.sql twice failed"; exit 1; }
check "applying it twice keeps the rows" 1 "$(val "select count(*) from public.baby_push_subs")"
admin -f apps/baby-logger/supabase/push.down.sql >/dev/null || { echo "push.down.sql failed"; exit 1; }
check "the rollback removes the table and functions" "0 0" "$(val "select count(*) from pg_class where relname = 'baby_push_subs'") $(val "select count(*) from pg_proc where proname like 'baby_push%' or proname = 'get_baby_vapid_private_key'")"
admin -f apps/baby-logger/supabase/push.sql >/dev/null || { echo "re-apply failed"; exit 1; }
check "it applies again after the rollback" t "$(as "$H1" "$(save $T1 https://push.example/one 180)")"

echo "3. Nothing-logged nudge"
N=apps/baby-logger/supabase/nudge
col() { val "select count(*) from information_schema.columns where table_name = 'baby_push_subs' and column_name = 'last_nudge_on'"; }
admin -f $N.sql >/dev/null || { echo "nudge.sql failed"; exit 1; }
check "a phone already on has had no nudge" "1 " "$(val "select count(*) || ' ' || coalesce(max(last_nudge_on)::text, '') from public.baby_push_subs")"
check "the sender records one" 2026-12-24 "$(val "set role service_role; update public.baby_push_subs set last_nudge_on = '2026-12-24' returning last_nudge_on" | tail -1)"
check "changing the gap keeps it" "t 2026-12-24" "$(as "$H1" "$(save $T1 https://push.example/one 150)") $(val "select last_nudge_on from public.baby_push_subs")"
has "the household still can't read the table" "permission denied" "$(as "$H1" "select last_nudge_on from public.baby_push_subs")"
has "nor can anon" "permission denied" "$(as anon "select last_nudge_on from public.baby_push_subs")"
admin -f $N.sql >/dev/null 2>&1; check "applying it twice is harmless" 1 "$(col)"
admin -f $N.down.sql >/dev/null || { echo "nudge.down.sql failed"; exit 1; }
check "the rollback removes the column and keeps the phone" "0 1" "$(col) $(val "select count(*) from public.baby_push_subs")"
admin -f $N.sql >/dev/null || { echo "re-apply failed"; exit 1; }
check "it applies again after the rollback" 1 "$(col)"

psql "$PGURL" -X -q -c "drop database baby_logger_test"
echo "Passed: $pass. Failed: $failed."
[ "$failed" = 0 ]
