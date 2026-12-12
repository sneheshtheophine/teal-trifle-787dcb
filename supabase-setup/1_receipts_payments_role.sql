-- Basix / EzyBill4u: "Receipts and payments only (enter and view)" login role
-- Project wisiuxifafojayhacbbc. Run once in Supabase → SQL Editor → New query → Run.
-- Safe to run again: every statement replaces what it creates.
-- If you run this file again, run 6_contra_for_receipts_login.sql straight after it (Al Najah contra).
--
-- What a 'receipts' login can do, enforced by row-level security in the database:
--   * open only the company it is linked to (registers row)
--   * SEE only receipts and payments of that company (no sales, purchases, journals, contra,
--     quotations, items, documents, settings row, Tally data or other companies)
--   * ENTER new receipts and payments (insert only)
--   * NOT edit, delete, review, approve or settle them against invoices or bills
--   * add attachments to its new receipts and payments, and open attachments of receipts and payments
-- Nothing here grants access to anyone. Access is still given one login at a time in
-- All companies → Logins.

begin;

-- 1. allow the new role value on members
alter table public.members drop constraint if exists members_role_check;
alter table public.members add constraint members_role_check
  check (role = any (array['contributor'::text, 'van'::text, 'plate'::text, 'receipts'::text]));

-- 2. is the signed-in person a receipts-and-payments login for company k?
create or replace function public.rp_only(k text)
returns boolean language sql stable security definer set search_path = public as $f$
  select exists (select 1 from public.members where register_key = k and user_id = auth.uid() and role = 'receipts')
$f$;

-- 3. full-company read must not include the new role (before this change every member that was
--    not a van or plate login could read the whole company)
create or replace function public.can_read(k text)
returns boolean language sql stable security definer set search_path = public as $f$
  select public.is_admin() or coalesce(public.member_role(k) not in ('van', 'plate', 'receipts'), false)
$f$;
-- can_write(k) already allows only owner/editor/contributor, so it stays as it is.

-- 4. what a receipts login may put in a new entry
create or replace function public.ezb_rp_entry_ok(d jsonb)
returns boolean language sql immutable set search_path = public as $f$
  select coalesce(d->>'type', '') in ('receipt', 'payment')
     and coalesce(d->>'deleted', 'false') <> 'true'
     and coalesce(d->>'reviewed', 'false') <> 'true'            -- the office reviews it
     and coalesce(d->>'enteredByFirm', 'false') <> 'true'
     and coalesce(d->>'approval', '') not in ('approved', 'rejected')
     and coalesce(d->'allocations', '[]'::jsonb) in ('[]'::jsonb, 'null'::jsonb)   -- the office settles invoices/bills
$f$;

-- 5. may a receipts login upload attachment chunks to this files path?
--    Path is data/users/<cid>/<entry id>/files. New entries upload before they are saved, so the entry may not
--    exist yet; if it does exist it must be a receipt or payment.
create or replace function public.ezb_rp_file_ok(k text, p text)
returns boolean language plpgsql stable security definer set search_path = public as $f$
declare base text := 'data/users/' || public.cid_of(k); mid text;
begin
  if base is null or not public.rp_only(k) then return false; end if;
  if left(p, length(base) + 1) <> (base || '/') or right(p, 6) <> '/files' then return false; end if;
  mid := substr(p, length(base) + 2, length(p) - length(base) - 7);
  if coalesce(mid, '') = '' or position('/' in mid) > 0 then return false; end if;
  return not exists (select 1 from public.docs where register_key = k and path = base and id = mid
                     and coalesce(data->>'type', '') not in ('receipt', 'payment'));
end $f$;

-- 6. reduced company profile for a receipts login (name, address, TRN, logo, ledgers, numbering;
--    no opening balances, Tally, vans, plates or ownerships)
create or replace function public.ezb_rp_settings(k text)
returns jsonb language plpgsql stable security definer set search_path = public as $f$
declare r record;
begin
  if not public.rp_only(k) then
    raise exception 'This login is not a receipts and payments login for this company.' using errcode = '42501';
  end if;
  select id, data into r from public.docs where register_key = k and path = 'registry'
  order by (data->>'primary') = 'true' desc nulls last, id limit 1;
  return jsonb_build_object('cid', r.id, 'settings',
    (coalesce(r.data, '{}'::jsonb) - 'openings' - 'openingsNote' - 'tally' - 'tallyOn' - 'vans' - 'plates' - 'ownerships')
    || jsonb_build_object('primary', true, 'vanMode', false, 'plateMode', false, 'productionOn', false));
end $f$;

-- 7. give a login receipts-and-payments-only access (manager only)
create or replace function public.ezb_grant_receipts(p_email text, p_register text)
returns void language plpgsql security definer set search_path = public, auth as $f$
declare v_uid uuid;
begin
  if not public.is_manager() then raise exception 'Only the firm owner can give access.' using errcode = '42501'; end if;
  if not exists (select 1 from public.registers where key = p_register) then raise exception 'No company %.', p_register; end if;
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email)) limit 1;
  if v_uid is null then raise exception 'No login for % yet.', p_email; end if;
  if exists (select 1 from public.admins where user_id = v_uid) then
    raise exception 'Basics Tax staff logins cannot be receipts and payments logins.'; end if;
  if exists (select 1 from public.members where user_id = v_uid and role in ('van', 'plate')) then
    raise exception 'This login is a van or number plate login. Use a different login for receipts and payments.'; end if;
  insert into public.members (register_key, user_id, email, role)
  values (p_register, v_uid, lower(trim(p_email)), 'receipts')
  on conflict (register_key, user_id) do update set role = 'receipts', van = null, ownership = null, email = excluded.email;
end $f$;

-- 8. full access ("Office: full company") now also switches a receipts login back to full access.
--    Before, an existing row kept its role, so choosing a role could silently do nothing.
create or replace function public.grant_access(p_email text, p_register text, p_role text)
returns void language plpgsql security definer set search_path = public, auth as $f$
declare v_uid uuid;
begin
  if not public.is_manager() then raise exception 'Only the firm owner can give access.' using errcode = '42501'; end if;
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email)) limit 1;
  if v_uid is null then raise exception 'No login for % yet.', p_email; end if;
  if exists (select 1 from public.members where user_id = v_uid and role = 'van') then
    raise exception 'This login is a van login and can only open its van. Use a different login for office access.';
  end if;
  if exists (select 1 from public.members where user_id = v_uid and role = 'plate') then
    raise exception 'This login is a number plate login and can only open its plate. Use a different login for office access.';
  end if;
  insert into public.members (register_key, user_id, email, role)
  values (p_register, v_uid, lower(trim(p_email)), 'contributor')
  on conflict (register_key, user_id) do update set email = excluded.email, role = 'contributor';
end $f$;

revoke all on function public.rp_only(text), public.ezb_rp_file_ok(text, text), public.ezb_rp_settings(text),
  public.ezb_grant_receipts(text, text) from public, anon;
grant execute on function public.rp_only(text), public.ezb_rp_entry_ok(jsonb), public.ezb_rp_file_ok(text, text),
  public.ezb_rp_settings(text), public.ezb_grant_receipts(text, text) to authenticated;

-- 9. row-level security policies (no UPDATE or DELETE policy: a receipts login cannot change or delete anything)
drop policy if exists registers_rp_read on public.registers;
create policy registers_rp_read on public.registers for select to authenticated
  using (public.rp_only(key));

drop policy if exists docs_rp_read on public.docs;
create policy docs_rp_read on public.docs for select to authenticated
  using (public.rp_only(register_key)
         and path = 'data/users/' || public.cid_of(register_key)
         and data->>'type' in ('receipt', 'payment'));

drop policy if exists docs_rp_insert on public.docs;
create policy docs_rp_insert on public.docs for insert to authenticated
  with check (public.rp_only(register_key)
              and path = 'data/users/' || public.cid_of(register_key)
              and public.ezb_rp_entry_ok(data));

drop policy if exists files_rp_read on public.files;
create policy files_rp_read on public.files for select to authenticated
  using (public.rp_only(register_key) and exists (
    select 1 from public.docs d
    where d.register_key = files.register_key
      and d.path = 'data/users/' || public.cid_of(files.register_key)
      and files.path = d.path || '/' || d.id || '/files'
      and d.data->>'type' in ('receipt', 'payment')));

drop policy if exists files_rp_insert on public.files;
create policy files_rp_insert on public.files for insert to authenticated
  with check (public.ezb_rp_file_ok(register_key, path));

commit;
