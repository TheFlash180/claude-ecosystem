-- Undoes cron_log_prune.sql. The log then grows without bound again. Runs
-- already pruned do not come back.
select cron.unschedule('cron-log-prune');
