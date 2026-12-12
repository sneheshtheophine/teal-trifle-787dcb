-- Basix v68: "Customer leads" login (Marketing).
-- A salesman login with role 'leads' can open only Marketing → Customer leads of one company:
-- it sees, adds and updates only the leads it entered itself, and the photos of those leads.
-- It cannot see or change anything else (no invoices, no reports, no other people's leads).
-- Office logins (full company) see and edit every lead, like any other entry.
-- Safe to run more than once. Run it in Supabase → SQL Editor, then deploy the v68 site files.

begin;

-- 1. allow the role value 'leads' on members, keeping every role value that is already allowed
do $$
declare def text; roles text[];
begin
  select pg_get_constraintdef(oid) into def from pg_constraint
   where conrelid = 'public.members'::regclass and conname = 'members_role_check';
  if def is null then
    roles := array['contributor', 'van', 'plate', 'receipts', 'supervisor'];
  else
    select array_agg(distinct m[1]) into roles from regexp_matches(def, '''([a-z_]+)''', 'g') as m;
  end if;
  if not ('leads' = any(roles)) then roles := array_append(roles, 'leads'::text); end if;
  execute 'alter table public.members drop constraint if exists members_role_check';
  execute format('alter table public.members add constraint members_role_check check (role = any (%L::text[]))', roles);
end $$;

-- 2. is the signed-in person a leads login for company k?
create or replace function public.leads_only(k text)
returns boolean language sql stable security definer set search_path = public as $f$
  select exists (select 1 from public.members where register_key = k and user_id = auth.uid() and role = 'leads')
$f$;

-- 3. full-company read must not include the leads role. can_read(k) is changed in place: 'leads' is added
--    to the list of limited roles it already excludes, so whatever else it contains stays the same.
do $$
declare def text;
begin
  select pg_get_functiondef('public.can_read(text)'::regprocedure) into def;
  if def !~ '''leads''' then
    if def ~ 'not in \(' then
      def := regexp_replace(def, 'not in \(', 'not in (''leads'', ', '');
      execute def;
    else
      raise exception 'can_read(k) has an unexpected form; add the role ''leads'' to its list of limited roles by hand.';
    end if;
  end if;
end $$;
-- can_write(k) allows only owner / editor / contributor, so a leads login cannot write normal entries.

-- 4. the email of the signed-in person, and whether a row is that person's own lead
create or replace function public.ezb_my_email()
returns text language sql stable as $f$ select lower(coalesce(auth.jwt()->>'email', '')) $f$;

create or replace function public.ezb_own_lead(d jsonb)
returns boolean language sql stable set search_path = public as $f$
  select coalesce(d->>'type', '') = 'lead' and lower(coalesce(d->>'createdBy', '')) = public.ezb_my_email()
$f$;

-- 5. a leads login's profile: company name, logo, its company id; no other settings
create or replace function public.ezb_lead_settings(k text)
returns jsonb language plpgsql stable security definer set search_path = public as $f$
declare r record;
begin
  if not public.leads_only(k) then raise exception 'No access.' using errcode = '42501'; end if;
  select id, data into r from public.docs where register_key = k and path = 'registry' order by (data->>'primary')::boolean desc nulls last limit 1;
  return jsonb_build_object('cid', coalesce(r.id, 'c_' || k), 'email', public.ezb_my_email(),
    'settings', jsonb_build_object('companyName', r.data->>'companyName', 'logo', r.data->>'logo', 'address', r.data->>'address'));
end $f$;

-- 6. a photo may be added under a lead the person owns, or under a new id that is not used yet
create or replace function public.ezb_lead_file_ok(k text, p text)
returns boolean language plpgsql stable security definer set search_path = public as $f$
declare base text := 'data/users/' || public.cid_of(k); did text;
begin
  if not public.leads_only(k) then return false; end if;
  if p !~ ('^' || base || '/[^/]+/files$') then return false; end if;
  did := split_part(substr(p, length(base) + 2), '/', 1);
  return not exists (select 1 from public.docs d where d.register_key = k and d.path = base and d.id = did)
      or exists (select 1 from public.docs d where d.register_key = k and d.path = base and d.id = did and public.ezb_own_lead(d.data));
end $f$;

-- 7. give a login the leads role (firm owner only), the same way as the other limited logins
create or replace function public.ezb_grant_leads(p_email text, p_register text)
returns void language plpgsql security definer set search_path = public, auth as $f$
declare v_uid uuid;
begin
  if not public.is_manager() then raise exception 'Only the firm owner can give access.' using errcode = '42501'; end if;
  if not exists (select 1 from public.registers where key = p_register) then raise exception 'No company %.', p_register; end if;
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email)) limit 1;
  if v_uid is null then raise exception 'No login for % yet.', p_email; end if;
  if exists (select 1 from public.admins where user_id = v_uid) then
    raise exception 'Basics Tax staff logins cannot be customer leads logins.'; end if;
  if exists (select 1 from public.members where user_id = v_uid and role in ('van', 'plate')) then
    raise exception 'This login is a van or number plate login. Use a different login for customer leads.'; end if;
  insert into public.members (register_key, user_id, email, role)
  values (p_register, v_uid, lower(trim(p_email)), 'leads')
  on conflict (register_key, user_id) do update set role = 'leads', van = null, ownership = null, email = excluded.email;
end $f$;

revoke all on function public.leads_only(text), public.ezb_lead_settings(text), public.ezb_lead_file_ok(text, text),
  public.ezb_grant_leads(text, text) from public, anon;
grant execute on function public.leads_only(text), public.ezb_my_email(), public.ezb_own_lead(jsonb), public.ezb_lead_settings(text),
  public.ezb_lead_file_ok(text, text), public.ezb_grant_leads(text, text) to authenticated;

-- 8. row rules for a leads login: own leads only (read, add, update; no delete)
drop policy if exists registers_leads_read on public.registers;
create policy registers_leads_read on public.registers for select to authenticated
  using (public.leads_only(key));

drop policy if exists docs_leads_read on public.docs;
create policy docs_leads_read on public.docs for select to authenticated
  using (public.leads_only(register_key) and path = 'data/users/' || public.cid_of(register_key) and public.ezb_own_lead(data));

drop policy if exists docs_leads_insert on public.docs;
create policy docs_leads_insert on public.docs for insert to authenticated
  with check (public.leads_only(register_key) and path = 'data/users/' || public.cid_of(register_key) and public.ezb_own_lead(data));

drop policy if exists docs_leads_update on public.docs;
create policy docs_leads_update on public.docs for update to authenticated
  using (public.leads_only(register_key) and path = 'data/users/' || public.cid_of(register_key) and public.ezb_own_lead(data))
  with check (public.leads_only(register_key) and path = 'data/users/' || public.cid_of(register_key) and public.ezb_own_lead(data));

drop policy if exists files_leads_read on public.files;
create policy files_leads_read on public.files for select to authenticated
  using (public.leads_only(register_key) and exists (
    select 1 from public.docs d
    where d.register_key = files.register_key and d.path = 'data/users/' || public.cid_of(files.register_key)
      and files.path = d.path || '/' || d.id || '/files' and public.ezb_own_lead(d.data)));

drop policy if exists files_leads_insert on public.files;
create policy files_leads_insert on public.files for insert to authenticated
  with check (public.ezb_lead_file_ok(register_key, path));

commit;
