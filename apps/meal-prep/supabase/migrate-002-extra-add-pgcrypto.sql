-- Fix: adding your own item to the shopping list failed every time. mealprep_extra_add called
-- gen_random_bytes() unqualified with search_path = public, but pgcrypto lives in the extensions schema,
-- so every call raised "function gen_random_bytes(integer) does not exist" (found 29 Nov 2026 while
-- testing the household volume guard; no custom item had been added in the 30 days before).
-- Applied with the Supabase MCP after Rickus's approval; schema.sql (copy of record) has the same body.
-- Grants are unchanged: create or replace keeps them. Rollback: migrate-002-extra-add-pgcrypto.down.sql.
create or replace function public.mealprep_extra_add(p_label text)
returns text language plpgsql security definer set search_path = public as $$
declare v_key text;
begin
  if coalesce(btrim(p_label), '') = '' then return null; end if;
  -- pgcrypto lives in the extensions schema, which search_path = public doesn't reach (fixed 29 Nov 2026).
  v_key := 'x-' || encode(extensions.gen_random_bytes(6), 'hex');
  insert into mealprep_ticks (item_key, label, checked, custom)
  values (v_key, btrim(p_label), false, true);
  return v_key;
end $$;
