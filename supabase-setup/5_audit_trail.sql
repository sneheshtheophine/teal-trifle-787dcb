-- Basix / EzyBill4u: audit trail (who entered and who changed every entry, and a change log)
-- Run AFTER 1_receipts_payments_role.sql, 2_cash_bank_pin_reports.sql and 4_cashbook_settings.sql (all already installed).
-- Supabase → SQL Editor → New query → paste this file → Run. Safe to run again: every statement replaces what it creates.
--
-- After this, all enforced here in the database (the browser cannot fake or skip it):
--   * Every new entry is stamped with createdBy (the login's email) and createdAt.
--   * Every save, delete, approval, settlement and settings change is stamped with updatedBy and updatedAt.
--     createdBy and createdAt can never be changed afterwards.
--   * Every change is written to doc_changes: when, which login, what happened (created, changed, deleted,
--     restored, removed) and, for changes, each field's old and new value.
--   * Nobody can edit or delete doc_changes from the app, not even Basics Tax staff.
--   * Only full-company logins and Basics Tax staff can read the change log (Activity screen and
--     History on an entry). Van, vehicle-owner and receipts-and-payments logins cannot.
-- Entries saved before this file was run keep their earlier "last saved by" history; the log starts from now.
-- Nobody gets new access from running this file.

begin;

-- 1. the change log (no insert, update or delete for browsers: only the trigger below writes to it)
create table if not exists public.doc_changes (
  id bigint generated always as identity primary key,
  register_key text not null,
  path text not null,
  doc_id text not null,
  action text not null check (action in ('created', 'changed', 'deleted', 'restored', 'removed')),
  doc_type text,
  doc_number text,
  party text,
  amount numeric,
  changed jsonb,          -- for 'changed' / 'deleted' / 'restored': { field: { "from": old, "to": new } }
  snapshot jsonb,         -- for 'removed' (row deleted outright): the entry as it was
  user_id uuid,
  user_email text,
  changed_at timestamptz not null default now()
);
create index if not exists doc_changes_company_time on public.doc_changes (register_key, changed_at desc);
create index if not exists doc_changes_entry on public.doc_changes (register_key, doc_id, changed_at desc);

alter table public.doc_changes enable row level security;
revoke all on public.doc_changes from anon, authenticated;
grant select on public.doc_changes to authenticated;

drop policy if exists doc_changes_read on public.doc_changes;
create policy doc_changes_read on public.doc_changes for select to authenticated
  using (public.can_read(register_key));   -- full-company logins of that company and Basics Tax staff

-- 2. who is saving? the signed-in login's email; 'system' for the SQL editor and server jobs
create or replace function public.ezb_audit_who()
returns text language sql stable set search_path = public as $f$
  select coalesce(nullif(auth.jwt()->>'email', ''), auth.uid()::text, 'system')
$f$;

-- 3. keep long values (logos, stamps, very long invoices) out of the log
create or replace function public.ezb_audit_short(v jsonb)
returns jsonb language sql immutable set search_path = public as $f$
  select case when v is null then null
              when length(v::text) > 6000 then to_jsonb('(long value, ' || length(v::text) || ' characters)')
              else v end
$f$;

-- 4. stamp createdBy / updatedBy on entries and settings (runs before the row is written)
create or replace function public.ezb_audit_stamp()
returns trigger language plpgsql security definer set search_path = public as $f$
declare
  who text := public.ezb_audit_who();
  ts jsonb := to_jsonb(to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
begin
  if new.data is null or jsonb_typeof(new.data) <> 'object' then return new; end if;
  if tg_op = 'INSERT' then
    new.data := new.data || jsonb_build_object('createdBy', who, 'createdAt', coalesce(new.data->'createdAt', ts), 'updatedBy', who, 'updatedAt', ts);
  else
    -- who entered it and when can never be changed
    new.data := new.data - 'createdBy' - 'createdAt';
    if old.data ? 'createdBy' then new.data := new.data || jsonb_build_object('createdBy', old.data->'createdBy'); end if;
    if old.data ? 'createdAt' then new.data := new.data || jsonb_build_object('createdAt', old.data->'createdAt'); end if;
    new.data := new.data || jsonb_build_object('updatedBy', who, 'updatedAt', ts);
  end if;
  return new;
end $f$;

-- 5. write the change log (runs after the row is written)
create or replace function public.ezb_audit_log()
returns trigger language plpgsql security definer set search_path = public as $f$
declare
  r record; o jsonb; n jsonb; cur jsonb; act text; diff jsonb := '{}'::jsonb; k text;
  noise text[] := array['updatedAt', 'updatedBy', 'createdAt', 'createdBy', 'edits', 'lastUpdate'];
begin
  if tg_op = 'DELETE' then r := old; o := old.data; act := 'removed';
  elsif tg_op = 'INSERT' then r := new; n := new.data; act := 'created';
  else
    r := new; o := old.data; n := new.data;
    for k in select jsonb_object_keys(coalesce(o, '{}'::jsonb) || coalesce(n, '{}'::jsonb)) loop
      if k = any(noise) then continue; end if;
      if (o->k) is distinct from (n->k) then
        diff := diff || jsonb_build_object(k, jsonb_build_object('from', public.ezb_audit_short(o->k), 'to', public.ezb_audit_short(n->k)));
      end if;
    end loop;
    if diff = '{}'::jsonb then return null; end if;   -- nothing real changed
    act := case when coalesce(n->>'deleted', '') = 'true' and coalesce(o->>'deleted', '') <> 'true' then 'deleted'
                when coalesce(o->>'deleted', '') = 'true' and coalesce(n->>'deleted', '') <> 'true' then 'restored'
                else 'changed' end;
  end if;
  cur := coalesce(n, o, '{}'::jsonb);
  insert into public.doc_changes (register_key, path, doc_id, action, doc_type, doc_number, party, amount, changed, snapshot, user_id, user_email)
  values (r.register_key, r.path, r.id, act,
    case when r.path = 'registry' then 'settings' else cur->>'type' end,
    left(coalesce(cur->>'number', cur->>'name', cur->>'code', cur->>'companyName'), 200),
    left(coalesce(nullif(cur->>'party', ''), cur->>'account'), 200),
    case when (cur->>'total') ~ '^-?[0-9]+(\.[0-9]+)?$' then (cur->>'total')::numeric end,
    case when act in ('changed', 'deleted', 'restored') then diff end,
    case when act = 'removed' then (select jsonb_object_agg(e.key, public.ezb_audit_short(e.value)) from jsonb_each(o) e) end,
    auth.uid(), public.ezb_audit_who());
  return null;
end $f$;

drop trigger if exists ezb_audit_stamp on public.docs;
create trigger ezb_audit_stamp before insert or update on public.docs
  for each row execute function public.ezb_audit_stamp();

drop trigger if exists ezb_audit_log on public.docs;
create trigger ezb_audit_log after insert or update or delete on public.docs
  for each row execute function public.ezb_audit_log();

commit;
