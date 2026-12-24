-- Rollback of nudge.sql. Deploy the previous send-baby-feed-reminders first:
-- the newer one selects this column and fails without it.
alter table public.baby_push_subs drop column if exists last_nudge_on;
