-- Rollback of push.sql: back to no feed-due pushes. The cron job and the
-- Vault secret are removed by hand, as they were created:
--   select cron.unschedule('baby-feed-reminders');
--   delete from vault.secrets where name = 'baby_vapid_private_key';
-- If household_volume_guard.sql lists baby_push_subs, its triggers go with
-- the table.
drop function if exists public.baby_push_save(text, text, text, text, integer);
drop function if exists public.baby_push_get(text);
drop function if exists public.baby_push_remove(text);
drop function if exists public.get_baby_vapid_private_key();
drop table if exists public.baby_push_subs;
