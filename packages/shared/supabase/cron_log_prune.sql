-- Keeps 30 days of pg_cron's run log. pg_cron never trims it itself: by
-- December 2026 it held every run since July and was the largest table in the
-- database. 30 days is plenty for "did the sync run, and what did it say".
-- Scheduled once, by hand. Copy of record. Rollback: cron_log_prune.down.sql.
select cron.schedule('cron-log-prune', '50 3 * * 1',
  $$ delete from cron.job_run_details where start_time < now() - interval '30 days' $$);
