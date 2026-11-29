-- Rollback of migrate-002-extra-add-pgcrypto.sql: the function as it was before (it fails on every call,
-- because gen_random_bytes isn't on its search_path). Only for undoing the change exactly.
create or replace function public.mealprep_extra_add(p_label text)
returns text language plpgsql security definer set search_path = public as $$
declare v_key text;
begin
  if coalesce(btrim(p_label), '') = '' then return null; end if;
  v_key := 'x-' || encode(gen_random_bytes(6), 'hex');
  insert into mealprep_ticks (item_key, label, checked, custom)
  values (v_key, btrim(p_label), false, true);
  return v_key;
end $$;
