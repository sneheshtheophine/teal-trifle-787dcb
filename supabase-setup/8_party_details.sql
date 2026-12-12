-- Basix v48: customer and supplier details on Receivables and Payables ledgers
-- Run AFTER files 1, 2, 4, 5, 6 and 7 (already installed). It does not change any of them.
-- Supabase → SQL Editor → New query → paste this file → Run. Safe to run again: every statement replaces what it creates.
--
-- The details are docs rows with data.type = 'party' in each company's data path, next to its items and entries, so the
-- existing security rules already apply: full-company logins read and write them; receipts-and-payments, van and
-- vehicle-owner logins do not receive them. The audit trail (file 5) logs every change to them like any entry.
--
-- What this file adds, enforced here in the database (the app checks the same rules first, with friendlier messages):
--   * a ledger name, a legal name and a side (customer or supplier) are required
--   * UAE party: TRN is empty or exactly 15 digits (spaces and dashes are removed before saving)
--     outside the UAE: the foreign tax number is letters, digits and dashes, up to 20 characters
--   * emirate is one of the seven, or empty; email, phone, payment terms (0-365 days), credit limit (0 or more)
--     and the opening balance date (a real date, not in the future) are checked when given
--   * one details row per ledger per company (a second one is refused)
-- Nobody gets new access from running this file.

begin;

-- 1. is this a UAE party? (country empty counts as the UAE)
create or replace function public.ezb_is_uae(c text)
returns boolean language sql immutable set search_path = public as $f$
  select coalesce(btrim(c), '') = '' or lower(btrim(c)) in ('united arab emirates', 'uae', 'u.a.e', 'u.a.e.', 'ae')
$f$;

-- 2. UAE TRN format: exactly 15 digits
create or replace function public.ezb_trn_ok(t text)
returns boolean language sql immutable set search_path = public as $f$
  select coalesce(t, '') ~ '^[0-9]{15}$'
$f$;

-- 3. the check that runs before a details row is saved; it also tidies the name and TRN
create or replace function public.ezb_party_check()
returns trigger language plpgsql set search_path = public as $f$
declare
  d jsonb := new.data; n text; t text; v text; dd date;
begin
  if coalesce(d->>'type', '') <> 'party' or coalesce(d->>'deleted', 'false') = 'true' then return new; end if;
  if new.path = 'registry' then raise exception 'Customer / supplier details cannot be saved as company settings.' using errcode = '23514'; end if;

  n := btrim(regexp_replace(coalesce(d->>'name', ''), '\s+', ' ', 'g'));
  if n = '' then raise exception 'Customer / supplier details need the ledger name.' using errcode = '23514'; end if;
  if length(n) > 200 then raise exception 'The ledger name is longer than 200 characters.' using errcode = '23514'; end if;
  d := jsonb_set(d, '{name}', to_jsonb(n));

  if coalesce(d->>'side', '') not in ('customer', 'supplier') then
    raise exception 'Details of %: choose customer or supplier.', n using errcode = '23514'; end if;
  if btrim(coalesce(d->>'legalName', '')) = '' then
    raise exception 'Details of %: enter the legal name. It prints on tax invoices.', n using errcode = '23514'; end if;

  t := coalesce(d->>'trn', '');
  if public.ezb_is_uae(d->>'country') then
    t := regexp_replace(t, '[\s-]', '', 'g');
    if t <> '' and not public.ezb_trn_ok(t) then
      raise exception 'Details of %: TRN must be exactly 15 digits (got "%").', n, d->>'trn' using errcode = '23514'; end if;
    v := coalesce(d->>'emirate', '');
    if v <> '' and v not in ('ABU DHABI', 'DUBAI', 'SHARJAH', 'AJMAN', 'UMM AL QUWAIN', 'RAS AL KHAIMAH', 'FUJAIRAH') then
      raise exception 'Details of %: emirate "%" is not one of the seven emirates.', n, v using errcode = '23514'; end if;
  else
    t := upper(regexp_replace(t, '\s', '', 'g'));
    if t <> '' and t !~ '^[A-Z0-9-]{1,20}$' then
      raise exception 'Details of %: tax number may have letters, digits and dashes only, up to 20.', n using errcode = '23514'; end if;
  end if;
  d := jsonb_set(d, '{trn}', to_jsonb(t));

  v := btrim(coalesce(d->>'email', ''));
  if v <> '' and v !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'Details of %: the email address "%" does not look right.', n, v using errcode = '23514'; end if;

  v := btrim(coalesce(d->>'phone', ''));
  if v <> '' and (v !~ '^[+0-9 ()/-]+$' or length(regexp_replace(v, '\D', '', 'g')) < 7) then
    raise exception 'Details of %: phone may have digits, spaces, + ( ) - only, at least 7 digits.', n using errcode = '23514'; end if;

  v := coalesce(d->>'termsDays', '');
  if v <> '' and (v !~ '^[0-9]{1,3}$' or v::int > 365) then
    raise exception 'Details of %: payment terms must be 0 to 365 days.', n using errcode = '23514'; end if;

  v := coalesce(d->>'creditLimit', '');
  if v <> '' and v !~ '^[0-9]+(\.[0-9]+)?$' then
    raise exception 'Details of %: credit limit must be zero or more.', n using errcode = '23514'; end if;

  v := coalesce(d->>'openDate', '');
  if v <> '' then
    if v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Details of %: opening balance date must be YYYY-MM-DD.', n using errcode = '23514'; end if;
    begin dd := v::date;
    exception when others then
      raise exception 'Details of %: opening balance date % is not a real date.', n, v using errcode = '23514';
    end;
    if dd > (now() at time zone 'Asia/Dubai')::date + 1 then
      raise exception 'Details of %: the opening balance date cannot be in the future.', n using errcode = '23514'; end if;
  end if;

  new.data := d;
  return new;
end $f$;

drop trigger if exists ezb_party_check on public.docs;
create trigger ezb_party_check before insert or update on public.docs
  for each row when (new.data->>'type' = 'party') execute function public.ezb_party_check();

-- 4. one details row per ledger per company (deleted rows do not count)
create unique index if not exists docs_party_name_uq on public.docs (register_key, path, lower(data->>'name'))
  where data->>'type' = 'party' and coalesce(data->>'deleted', 'false') <> 'true';

grant execute on function public.ezb_is_uae(text), public.ezb_trn_ok(text) to authenticated;

commit;
