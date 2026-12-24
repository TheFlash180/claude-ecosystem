-- Baby Logger: "nothing logged today" (December 2026).
-- Copy of record; applied as migration baby_logger_nudge, before the version
-- of send-baby-feed-reminders that reads it.
-- Rollback: nudge.down.sql. Test: tooling/test-baby-logger.sh.
--
-- The South African day this phone last got the "nothing logged today" push,
-- so it gets one a day at most. Only the sender (service_role) reads or
-- writes it; the table's grants and RLS (push.sql) are unchanged.
alter table public.baby_push_subs add column if not exists last_nudge_on date;
