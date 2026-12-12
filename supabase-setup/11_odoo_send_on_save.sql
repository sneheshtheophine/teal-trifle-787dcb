-- Basix v50: timesheets go to Odoo as soon as the supervisor saves (no longer waiting for office approval)
-- Run AFTER 9_timesheets_supervisors.sql. Safe to run again.
--
--   * odoo_ts_map: which Odoo timesheet line belongs to which Basix timesheet row. Kept apart from the rows themselves,
--     so a supervisor saving again can never lose the link (and so never makes a second line in Odoo).
--     Browsers cannot read or change it; only the odoo-sync function does.
--   * odoo_links.running_until / rerun: only one sync per company at a time; saves made during a run are picked up
--     by a second pass, so nothing is sent twice and nothing is missed.
--   * supervisors may START a push of their company's timesheets (they still cannot see or change the connection).
--   * ezb_odoo_ts_status: the Odoo state of a day's rows, for the ✓ / error badges (office: all rows; supervisor: own team).

begin;

create table if not exists public.odoo_ts_map (
  register_key text not null,
  doc_id text not null,
  line_id integer,
  hash text,
  error text,
  sent_at timestamptz,
  primary key (register_key, doc_id)
);
alter table public.odoo_ts_map enable row level security;
revoke all on public.odoo_ts_map from anon, authenticated;

alter table public.odoo_links add column if not exists running_until timestamptz;
alter table public.odoo_links add column if not exists rerun boolean not null default false;

create or replace function public.ezb_odoo_can(k text)
returns boolean language sql stable security definer set search_path = public as $f$
  select public.is_admin() or public.can_write(k) or public.sup_only(k)
$f$;

create or replace function public.ezb_odoo_ts_status(k text, p_date text)
returns table (doc_id text, line_id integer, error text, sent_at timestamptz)
language sql stable security definer set search_path = public as $f$
  select m.doc_id, m.line_id, m.error, m.sent_at
  from public.odoo_ts_map m
  join public.docs d on d.register_key = m.register_key and d.id = m.doc_id and d.path = 'data/users/' || public.cid_of(k)
  where m.register_key = k and d.data->>'date' = p_date
    and (public.can_read(k)
         or (public.sup_only(k) and lower(coalesce(d.data->>'supervisor', '')) = public.ezb_sup_email(k)))
$f$;

revoke all on function public.ezb_odoo_ts_status(text, text) from public, anon;
grant execute on function public.ezb_odoo_can(text), public.ezb_odoo_ts_status(text, text) to authenticated;

commit;
