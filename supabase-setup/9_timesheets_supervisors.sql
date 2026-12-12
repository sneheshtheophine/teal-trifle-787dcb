-- Basix v49: labour timesheets with "Supervisor" logins, and the Odoo connection (projects, employees, timesheets)
-- Run AFTER files 1, 2, 4, 5, 6, 7 and 8. Supabase → SQL Editor → New query → paste this file → Run.
-- Safe to run again: every statement replaces what it creates.
--
-- What a 'supervisor' login can do, enforced here by row-level security:
--   * open only the company it is linked to
--   * SEE only: the projects, the labourers assigned to it, and the timesheets of those labourers
--     (no accounts, entries, settings, other supervisors' teams, Odoo key or other companies)
--   * ENTER and CHANGE the daily timesheet of its own labourers, until the office approves the day
--   * NOT approve, delete, add labourers, or change a labourer's details or supervisor
-- Labourers, projects and approvals are kept by full-company logins (the office).
-- The Odoo API key is stored in a table browsers can never read; only the odoo-sync function uses it.
-- Nobody gets new access from running this file: supervisor access is given one login at a time in
-- All companies → Logins.

begin;

-- 1. allow the new role value on members (the existing values stay)
alter table public.members drop constraint if exists members_role_check;
alter table public.members add constraint members_role_check
  check (role = any (array['contributor'::text, 'van'::text, 'plate'::text, 'receipts'::text, 'supervisor'::text]));

-- 2. full-company read must not include supervisors
create or replace function public.can_read(k text)
returns boolean language sql stable security definer set search_path = public as $f$
  select public.is_admin() or coalesce(public.member_role(k) not in ('van', 'plate', 'receipts', 'supervisor'), false)
$f$;

-- 3. is the signed-in person a supervisor login of company k, and which email does it carry?
create or replace function public.sup_only(k text)
returns boolean language sql stable security definer set search_path = public as $f$
  select exists (select 1 from public.members where register_key = k and user_id = auth.uid() and role = 'supervisor')
$f$;
create or replace function public.ezb_sup_email(k text)
returns text language sql stable security definer set search_path = public as $f$
  select lower(trim(email)) from public.members where register_key = k and user_id = auth.uid() and role = 'supervisor' limit 1
$f$;

-- 4. may this supervisor write this timesheet row? (its own labourer, not approved, sensible date)
create or replace function public.ezb_sup_ts_ok(k text, p text, d jsonb)
returns boolean language sql stable security definer set search_path = public as $f$
  select coalesce(d->>'type', '') = 'timesheet'
     and lower(coalesce(d->>'supervisor', '')) = public.ezb_sup_email(k)
     and coalesce(d->>'approved', 'false') <> 'true'
     and coalesce(d->>'locked', 'false') <> 'true'
     and coalesce(d->>'date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     and (d->>'date') <= to_char((now() at time zone 'Asia/Dubai') + interval '1 day', 'YYYY-MM-DD')
     and exists (select 1 from public.docs l
                 where l.register_key = k and l.path = p and l.id = d->>'labourerId'
                   and l.data->>'type' = 'labourer' and coalesce(l.data->>'deleted', 'false') <> 'true'
                   and lower(coalesce(l.data->>'supervisor', '')) = public.ezb_sup_email(k))
$f$;

-- 5. reduced company profile for a supervisor login (name, logo, address and the timesheet rules only)
create or replace function public.ezb_sup_settings(k text)
returns jsonb language plpgsql stable security definer set search_path = public as $f$
declare r record;
begin
  if not public.sup_only(k) then
    raise exception 'This login is not a supervisor login for this company.' using errcode = '42501';
  end if;
  select id, data into r from public.docs where register_key = k and path = 'registry'
  order by (data->>'primary') = 'true' desc nulls last, id limit 1;
  return jsonb_build_object('cid', r.id, 'email', public.ezb_sup_email(k), 'settings', jsonb_build_object(
    'companyName', r.data->'companyName', 'address', r.data->'address', 'logo', r.data->'logo',
    'ts', coalesce(r.data->'ts', '{}'::jsonb), 'timesheetsOn', true, 'primary', true,
    'vanMode', false, 'plateMode', false, 'productionOn', false));
end $f$;

-- 6. the supervisor logins of a company (for assigning labourers), readable by the office
create or replace function public.ezb_supervisors(k text)
returns table (email text, user_id uuid) language sql stable security definer set search_path = public as $f$
  select lower(m.email), m.user_id from public.members m
  where m.register_key = k and m.role = 'supervisor' and public.can_read(k)
  order by 1
$f$;

-- 7. give a login supervisor-only access (firm owner only)
create or replace function public.ezb_grant_supervisor(p_email text, p_register text)
returns void language plpgsql security definer set search_path = public, auth as $f$
declare v_uid uuid;
begin
  if not public.is_manager() then raise exception 'Only the firm owner can give access.' using errcode = '42501'; end if;
  if not exists (select 1 from public.registers where key = p_register) then raise exception 'No company %.', p_register; end if;
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email)) limit 1;
  if v_uid is null then raise exception 'No login for % yet.', p_email; end if;
  if exists (select 1 from public.admins where user_id = v_uid) then
    raise exception 'Basics Tax staff logins cannot be supervisor logins.'; end if;
  if exists (select 1 from public.members where user_id = v_uid and role in ('van', 'plate')) then
    raise exception 'This login is a van or number plate login. Use a different login for the supervisor.'; end if;
  insert into public.members (register_key, user_id, email, role)
  values (p_register, v_uid, lower(trim(p_email)), 'supervisor')
  on conflict (register_key, user_id) do update set role = 'supervisor', van = null, ownership = null, email = excluded.email;
end $f$;

-- 8. row-level security for supervisors (no DELETE policy: a supervisor cannot delete anything)
drop policy if exists registers_sup_read on public.registers;
create policy registers_sup_read on public.registers for select to authenticated
  using (public.sup_only(key));

drop policy if exists docs_sup_read on public.docs;
create policy docs_sup_read on public.docs for select to authenticated
  using (public.sup_only(register_key)
         and path = 'data/users/' || public.cid_of(register_key)
         and (data->>'type' = 'project'
              or (data->>'type' in ('labourer', 'timesheet') and lower(coalesce(data->>'supervisor', '')) = public.ezb_sup_email(register_key))));

drop policy if exists docs_sup_insert on public.docs;
create policy docs_sup_insert on public.docs for insert to authenticated
  with check (public.sup_only(register_key)
              and path = 'data/users/' || public.cid_of(register_key)
              and public.ezb_sup_ts_ok(register_key, path, data));

drop policy if exists docs_sup_update on public.docs;
create policy docs_sup_update on public.docs for update to authenticated
  using (public.sup_only(register_key)
         and path = 'data/users/' || public.cid_of(register_key)
         and data->>'type' = 'timesheet'
         and lower(coalesce(data->>'supervisor', '')) = public.ezb_sup_email(register_key)
         and coalesce(data->>'locked', 'false') <> 'true' and coalesce(data->>'approved', 'false') <> 'true')
  with check (public.sup_only(register_key)
              and path = 'data/users/' || public.cid_of(register_key)
              and public.ezb_sup_ts_ok(register_key, path, data));

-- 9. every timesheet row is checked before it is saved, whoever saves it
create or replace function public.ezb_timesheet_check()
returns trigger language plpgsql set search_path = public as $f$
declare d jsonb := new.data; h numeric; o1 numeric; o2 numeric; v text;
begin
  if coalesce(d->>'type', '') <> 'timesheet' or coalesce(d->>'deleted', 'false') = 'true' then return new; end if;
  v := coalesce(d->>'date', '');
  if v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Timesheet: the date must be YYYY-MM-DD.' using errcode = '23514'; end if;
  begin perform v::date; exception when others then raise exception 'Timesheet: % is not a real date.', v using errcode = '23514'; end;
  if coalesce(d->>'labourerId', '') = '' then raise exception 'Timesheet: the labourer is missing.' using errcode = '23514'; end if;
  if coalesce(d->>'status', '') not in ('present', 'halfday', 'absent', 'sick', 'leave', 'unpaid', 'holiday', 'off') then
    raise exception 'Timesheet of %: status "%" is not allowed.', d->>'labourer', d->>'status' using errcode = '23514'; end if;
  for v in select unnest(array['hours', 'ot125', 'ot150', 'breakMin']) loop
    if coalesce(d->>v, '') <> '' and (d->>v) !~ '^[0-9]+(\.[0-9]+)?$' then
      raise exception 'Timesheet of %: % must be a number, zero or more.', d->>'labourer', v using errcode = '23514'; end if;
  end loop;
  h := coalesce(nullif(d->>'hours', '')::numeric, 0); o1 := coalesce(nullif(d->>'ot125', '')::numeric, 0); o2 := coalesce(nullif(d->>'ot150', '')::numeric, 0);
  if h + o1 + o2 > 24 then raise exception 'Timesheet of % on %: more than 24 hours in one day.', d->>'labourer', d->>'date' using errcode = '23514'; end if;
  if d->>'status' in ('absent', 'sick', 'leave', 'unpaid', 'off') and h + o1 + o2 > 0 then
    raise exception 'Timesheet of % on %: hours entered but the status is %.', d->>'labourer', d->>'date', d->>'status' using errcode = '23514'; end if;
  for v in select unnest(array['timeIn', 'timeOut']) loop
    if coalesce(d->>v, '') <> '' and (d->>v) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'Timesheet of %: time must be HH:MM.', d->>'labourer' using errcode = '23514'; end if;
  end loop;
  return new;
end $f$;
drop trigger if exists ezb_timesheet_check on public.docs;
create trigger ezb_timesheet_check before insert or update on public.docs
  for each row when (new.data->>'type' = 'timesheet') execute function public.ezb_timesheet_check();

-- one timesheet row per labourer per day per company
create unique index if not exists docs_timesheet_day_uq on public.docs (register_key, path, (data->>'labourerId'), (data->>'date'))
  where data->>'type' = 'timesheet' and coalesce(data->>'deleted', 'false') <> 'true';
-- fast loading of a supervisor's rows
create index if not exists docs_type_sup_idx on public.docs (register_key, (data->>'type'), (lower(data->>'supervisor')));

-- 10. the Odoo connection of a company. RLS on with no policies: browsers can never read it (the API key is inside).
create table if not exists public.odoo_links (
  register_key text primary key,
  url text not null,
  db text not null,
  login text not null,
  api_key text not null,
  enabled boolean not null default true,
  last_run timestamptz,
  last_ok timestamptz,
  last_error text,
  last_counts jsonb,
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.odoo_links enable row level security;
revoke all on public.odoo_links from anon, authenticated;

-- save the connection (office of that company or firm staff). An empty key keeps the saved one.
create or replace function public.ezb_odoo_set(k text, p_url text, p_db text, p_login text, p_key text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public as $f$
begin
  if not (public.is_admin() or public.can_write(k)) then raise exception 'Your login cannot change this company.' using errcode = '42501'; end if;
  if coalesce(trim(p_url), '') !~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?/?$' then raise exception 'Odoo address must look like https://yourcompany.odoo.com'; end if;
  if coalesce(trim(p_db), '') = '' or coalesce(trim(p_login), '') = '' then raise exception 'Enter the Odoo database and login.'; end if;
  if coalesce(trim(p_key), '') = '' and not exists (select 1 from public.odoo_links where register_key = k) then raise exception 'Enter the Odoo API key.'; end if;
  insert into public.odoo_links (register_key, url, db, login, api_key, enabled, updated_at, updated_by)
  values (k, rtrim(trim(p_url), '/'), trim(p_db), trim(p_login), trim(p_key), coalesce(p_enabled, true), now(), public.ezb_audit_who())
  on conflict (register_key) do update set url = excluded.url, db = excluded.db, login = excluded.login,
    api_key = case when coalesce(trim(p_key), '') = '' then public.odoo_links.api_key else excluded.api_key end,
    enabled = excluded.enabled, updated_at = now(), updated_by = excluded.updated_by, last_error = null;
end $f$;

-- what the office may see about the connection (never the key)
create or replace function public.ezb_odoo_status(k text)
returns jsonb language sql stable security definer set search_path = public as $f$
  select case when not public.can_read(k) then null else
    (select jsonb_build_object('url', url, 'db', db, 'login', login, 'enabled', enabled, 'has_key', api_key <> '',
       'last_run', last_run, 'last_ok', last_ok, 'last_error', last_error, 'last_counts', last_counts, 'updated_by', updated_by, 'updated_at', updated_at)
     from public.odoo_links where register_key = k) end
$f$;

-- may the signed-in person start a sync of company k? (used by the odoo-sync function)
create or replace function public.ezb_odoo_can(k text)
returns boolean language sql stable security definer set search_path = public as $f$
  select public.is_admin() or public.can_write(k)
$f$;

revoke all on function public.sup_only(text), public.ezb_sup_email(text), public.ezb_sup_ts_ok(text, text, jsonb), public.ezb_sup_settings(text),
  public.ezb_supervisors(text), public.ezb_grant_supervisor(text, text), public.ezb_odoo_set(text, text, text, text, text, boolean),
  public.ezb_odoo_status(text), public.ezb_odoo_can(text) from public, anon;
grant execute on function public.sup_only(text), public.ezb_sup_email(text), public.ezb_sup_ts_ok(text, text, jsonb), public.ezb_sup_settings(text),
  public.ezb_supervisors(text), public.ezb_grant_supervisor(text, text), public.ezb_odoo_set(text, text, text, text, text, boolean),
  public.ezb_odoo_status(text), public.ezb_odoo_can(text) to authenticated;

commit;
