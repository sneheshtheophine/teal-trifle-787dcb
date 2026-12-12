-- Basix / EzyBill4u: contra entries for the "Receipts and payments only" login (Al Najah only)
-- Run AFTER 1_receipts_payments_role.sql (already installed). If you ever run 1_receipts_payments_role.sql
-- again, run this file straight after it.
-- Supabase → SQL Editor → New query → paste this file → Run. Safe to run again: every statement replaces what it creates.
--
-- After this, all enforced here in the database:
--   * The receipts-and-payments login of Al Najah Pipeline Installation LLC (alnajah) can also SEE contra
--     entries of that company and ENTER new ones (cash deposited in bank, cash withdrawn, bank to bank).
--   * Same limits as its receipts and payments: insert only, never edit, delete, review or approve.
--   * Receipts-and-payments logins of every other company stay as they were: receipts and payments only.
--   * To add another company later, add its short name in ezb_rp_contra_allowed below, add it to
--     RP_CONTRA_COMPANIES in assets/core.js, and run this file again.
-- Nobody gets new access from running this file.

begin;

-- 1. companies whose receipts-and-payments login may also enter contra
create or replace function public.ezb_rp_contra_allowed(k text)
returns boolean language sql immutable set search_path = public as $f$
  select coalesce(k, '') in ('alnajah')
$f$;

-- 2. entry types a receipts login of company k may see and enter
create or replace function public.ezb_rp_types(k text)
returns text[] language sql immutable set search_path = public as $f$
  select case when public.ezb_rp_contra_allowed(k) then array['receipt', 'payment', 'contra']
              else array['receipt', 'payment'] end
$f$;

-- 3. what a receipts login of company k may put in a new entry (same rules as ezb_rp_entry_ok(d), per company)
create or replace function public.ezb_rp_entry_ok(k text, d jsonb)
returns boolean language sql immutable set search_path = public as $f$
  select coalesce(d->>'type', '') = any (public.ezb_rp_types(k))
     and coalesce(d->>'deleted', 'false') <> 'true'
     and coalesce(d->>'reviewed', 'false') <> 'true'            -- the office reviews it
     and coalesce(d->>'enteredByFirm', 'false') <> 'true'
     and coalesce(d->>'approval', '') not in ('approved', 'rejected')
     and coalesce(d->'allocations', '[]'::jsonb) in ('[]'::jsonb, 'null'::jsonb)   -- the office settles invoices/bills
     and (coalesce(d->>'type', '') <> 'contra' or jsonb_typeof(d->'lines') = 'array')
$f$;

-- 4. attachment uploads: the entry may not exist yet; if it does it must be a type this login may enter
create or replace function public.ezb_rp_file_ok(k text, p text)
returns boolean language plpgsql stable security definer set search_path = public as $f$
declare base text := 'data/users/' || public.cid_of(k); mid text;
begin
  if base is null or not public.rp_only(k) then return false; end if;
  if left(p, length(base) + 1) <> (base || '/') or right(p, 6) <> '/files' then return false; end if;
  mid := substr(p, length(base) + 2, length(p) - length(base) - 7);
  if coalesce(mid, '') = '' or position('/' in mid) > 0 then return false; end if;
  return not exists (select 1 from public.docs where register_key = k and path = base and id = mid
                     and not (coalesce(data->>'type', '') = any (public.ezb_rp_types(k))));
end $f$;

revoke all on function public.ezb_rp_file_ok(text, text) from public, anon;
grant execute on function public.ezb_rp_contra_allowed(text), public.ezb_rp_types(text),
  public.ezb_rp_entry_ok(text, jsonb), public.ezb_rp_file_ok(text, text) to authenticated;

-- 5. row-level security policies (still no UPDATE or DELETE policy for a receipts login)
drop policy if exists docs_rp_read on public.docs;
create policy docs_rp_read on public.docs for select to authenticated
  using (public.rp_only(register_key)
         and path = 'data/users/' || public.cid_of(register_key)
         and data->>'type' = any (public.ezb_rp_types(register_key)));

drop policy if exists docs_rp_insert on public.docs;
create policy docs_rp_insert on public.docs for insert to authenticated
  with check (public.rp_only(register_key)
              and path = 'data/users/' || public.cid_of(register_key)
              and public.ezb_rp_entry_ok(register_key, data));

drop policy if exists files_rp_read on public.files;
create policy files_rp_read on public.files for select to authenticated
  using (public.rp_only(register_key) and exists (
    select 1 from public.docs d
    where d.register_key = files.register_key
      and d.path = 'data/users/' || public.cid_of(files.register_key)
      and files.path = d.path || '/' || d.id || '/files'
      and d.data->>'type' = any (public.ezb_rp_types(files.register_key))));

commit;
