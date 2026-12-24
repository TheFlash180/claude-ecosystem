-- Rollback of time_tbc.sql. Deploy the previous sync-f1, sync-rugby,
-- send-sport-reminders, sport-calendar and send-morning-digest first, and put
-- the previous site back: the newer ones select this column and fail without it.
-- A fixture with no confirmed time then shows as 12:00 until its sync next runs.
alter table public.sport_events drop column if exists time_tbc;
