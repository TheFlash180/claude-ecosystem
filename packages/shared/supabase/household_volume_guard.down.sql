-- Rollback of household_volume_guard.sql (SI-03): removes the triggers, functions and window table. No app
-- data is touched; the apps write exactly as before the guard.
do $$
declare
  t text;
begin
  foreach t in array array[
    'dashboard_push_subs',
    'glovebox_push_subs', 'glovebox_people', 'glovebox_vehicles',
    'marvel_push_subs', 'marvel_push_reminders', 'marvel_watched',
    'mealprep_recipes', 'mealprep_cook_list', 'mealprep_ticks', 'mealprep_push_subs',
    'pricewatch_products', 'pricewatch_prices', 'pricewatch_tracks', 'pricewatch_links', 'pricewatch_push_subs',
    'sport_push_subs', 'sport_push_reminders',
    'baby_push_subs'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists household_guard on public.%I', t);
      execute format('drop trigger if exists household_guard_new on public.%I', t);
    end if;
  end loop;
end $$;
drop function if exists public.household_guard();
drop function if exists public.household_guard_new();
drop function if exists public.household_volume_bytes();
drop function if exists public.household_guard_cap(text);
drop function if exists public.household_volume_limit();
drop function if exists public.household_guarded_tables();
drop table if exists public.household_guard_window;
