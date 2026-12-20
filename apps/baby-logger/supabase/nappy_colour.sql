-- Baby Logger: poo colour on a nappy (December 2026).
-- Copy of record; applied as migration baby_logger_nappy_colour.
-- Rollback: nappy_colour.down.sql. Test: tooling/test-baby-logger.sh.
--
-- Optional, and only for a dirty nappy: black (meconium), green, yellow,
-- brown, pale, red. What each means, with its source, is in
-- src/lib/pooColour.ts. The "household members" policy already covers the
-- new column, and realtime sends whole rows, so nothing else changes.
alter table public.nappy_events add column if not exists colour text;
alter table public.nappy_events drop constraint if exists nappy_events_colour_check;
alter table public.nappy_events add constraint nappy_events_colour_check
  check (colour is null or (nappy_type <> 'wet' and colour in ('black', 'green', 'yellow', 'brown', 'pale', 'red')));
