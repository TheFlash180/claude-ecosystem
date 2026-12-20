-- Rollback of nappy_colour.sql. Drops any colours logged since.
alter table public.nappy_events drop constraint if exists nappy_events_colour_check;
alter table public.nappy_events drop column if exists colour;
