-- Basix / EzyBill4u: the Receipts & Payments report for "Receipts and payments only" logins (Al Najah only)
-- Run AFTER 4_cashbook_settings.sql (already installed). If you ever run 2_cash_bank_pin_reports.sql or
-- 4_cashbook_settings.sql again, run this file straight after them.
-- Supabase → SQL Editor → New query → paste this file → Run. Safe to run again: every statement replaces what it creates.
--
-- After this, all enforced here in the database:
--   * In Settings → Cash books, a FULL-COMPANY login also chooses for the Receipts & Payments report:
--       Not shown / Shown, no PIN / Shown, PIN needed (its own 4-digit PIN).
--   * The report covers only the cash, bank and card accounts that are shown to the receipts-and-payments
--     login in the same settings:
--       report "Shown, PIN needed": every shown account, including those with their own PIN
--       report "Shown, no PIN":     only the accounts shown with no PIN (PIN accounts are left out)
--   * Same protection as the cash books: only a signed-in receipts-and-payments login of the company can open it,
--     5 wrong PINs lock it, and changing its PIN or choice closes it on every device at once.
--   * The figures are worked out live, so changing an account's choice changes the report at once.
-- Nobody gets new access from running this file: the report starts as "Not shown".

begin;

-- 1. a report_pins row is either one account's cash book ('book') or the Receipts & Payments report ('report', ledger '*')
alter table public.report_pins add column if not exists kind text not null default 'book';
alter table public.report_pins drop constraint if exists report_pins_kind_ok;
alter table public.report_pins add constraint report_pins_kind_ok check (kind in ('book', 'report'));

-- 2. cash and bank movements, now with the entry id so one entry across two accounts can be netted
create or replace function public.ezb_cash_movements(k text)
returns jsonb language plpgsql stable security definer set search_path = public as $f$
declare s jsonb; base text; res jsonb;
begin
  base := 'data/users/' || public.cid_of(k);
  select data into s from public.docs where register_key = k and path = 'registry'
  order by (data->>'primary') = 'true' desc nulls last, id limit 1;
  s := coalesce(s, '{}'::jsonb);

  with d as (
    select id, data, data->>'type' as t,
      case when public.ezb_clean(data->>'cashAccount') <> '' then public.ezb_clean(data->>'cashAccount')
           when coalesce(data->>'mode', '') <> '' then case when data->>'mode' = 'Cash' then 'Cash' else 'Bank' end
           else '' end as st,
      case when data->'total' is null or jsonb_typeof(data->'total') = 'null' or data->>'total' = ''
           then round(public.ezb_num(data->'net') + public.ezb_num(data->'vat'), 2)
           else round(public.ezb_num(data->'total'), 2) end as total,
      case when jsonb_typeof(data->'lines') = 'array' then data->'lines' else '[]'::jsonb end as lines
    from public.docs
    where register_key = k and path = base
      and data->>'type' in ('sales', 'purchase', 'receipt', 'payment', 'journal', 'contra')
      and coalesce(data->>'deleted', 'false') <> 'true'
      and coalesce(data->>'approval', '') not in ('pending', 'rejected')
  ),
  fixed as (
    select lower(public.ezb_clean(key)) as lk, lower(public.ezb_clean(value #>> '{}')) as g, public.ezb_clean(key) as name
    from jsonb_each(case when jsonb_typeof(s->'ledgers') = 'object' then s->'ledgers' else '{}'::jsonb end)
  ),
  cand as (
    select st as name from d where t in ('sales', 'purchase') and st <> ''
    union all select coalesce(nullif(st, ''), 'Cash') from d where t in ('receipt', 'payment')
    union all select public.ezb_clean(l->>'account') from d, jsonb_array_elements(d.lines) l where t = 'contra'
    union all select name from fixed where g = 'cash & bank'
  ),
  cash1 as (
    select lower(c.name) as lk, coalesce(max(f.name), min(c.name)) as name
    from cand c left join fixed f on f.lk = lower(c.name)
    where c.name <> ''
      and lower(c.name) not in ('sales', 'purchases', 'rounding off', 'suspense')
      and not exists (select 1 from fixed f2 where f2.lk = lower(c.name) and f2.g <> 'cash & bank')
    group by lower(c.name)
  ),
  mv as (
    select id, data, t, coalesce(nullif(st, ''), 'Cash') as ledger,
           case when t in ('sales', 'receipt') then total else -total end as amount,
           null::text as other
    from d where (t in ('receipt', 'payment')) or (t in ('sales', 'purchase') and st <> '')
    union all
    select d.id, d.data, d.t, public.ezb_clean(l->>'account'),
           round(public.ezb_num(l->'debit') - public.ezb_num(l->'credit'), 2),
           (select string_agg(distinct public.ezb_clean(o->>'account'), ', ')
              from jsonb_array_elements(d.lines) o
             where lower(public.ezb_clean(o->>'account')) <> lower(public.ezb_clean(l->>'account'))
               and public.ezb_clean(o->>'account') <> '')
    from d, jsonb_array_elements(d.lines) l where d.t in ('journal', 'contra')
  ),
  rows as (
    select m.id, m.t, m.data->>'date' as date, m.data->>'number' as number,
           coalesce(nullif(m.other, ''), nullif(public.ezb_clean(m.data->>'party'), ''), public.ezb_clean(m.data->>'account')) as party,
           public.ezb_clean(m.data->>'description') as description,
           c.name as ledger, m.amount
    from mv m join cash1 c on c.lk = lower(public.ezb_clean(m.ledger))
    where abs(m.amount) >= 0.005
  ),
  opens as (
    select c.name, round(sum(public.ezb_num(o.value)), 2) as amt
    from jsonb_each(case when jsonb_typeof(s->'openings') = 'object' then s->'openings' else '{}'::jsonb end) o
    join cash1 c on c.lk = lower(public.ezb_clean(o.key))
    group by c.name
  )
  select jsonb_build_object(
    'company', coalesce(nullif(public.ezb_clean(s->>'companyName'), ''), (select name from public.registers where key = k)),
    'ledgers', coalesce((select jsonb_agg(name order by name) from cash1), '[]'::jsonb),
    'openings', coalesce((select jsonb_object_agg(name, amt) from opens where abs(amt) >= 0.005), '{}'::jsonb),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'type', t, 'date', date, 'number', number,
              'party', party, 'description', description, 'ledger', ledger, 'amount', amount)
              order by date nulls first, t, number, id) from rows), '[]'::jsonb))
  into res;
  return res;
end $f$;

-- 3. what one row may show: a cash book shows its own account; the report shows the accounts it covers
create or replace function public.ezb_pin_payload(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $f$
declare r public.report_pins; m jsonb; lk text; v_keys text[]; v_names jsonb; v_left int;
begin
  select * into r from public.report_pins where id = p_id;
  if not found or not public.ezb_pin_allowed(r.register_key) then return null; end if;
  m := public.ezb_cash_movements(r.register_key);
  if r.kind = 'report' then
    -- shown accounts that still exist; PIN accounts only when the report itself needs a PIN
    select coalesce(array_agg(lower(b.ledger)), '{}'), coalesce(jsonb_agg(b.ledger order by lower(b.ledger)), '[]'::jsonb)
      into v_keys, v_names
      from public.report_pins b
     where b.register_key = r.register_key and b.kind = 'book' and (r.pin_hash is not null or b.pin_hash is null)
       and exists (select 1 from jsonb_array_elements_text(m->'ledgers') x where lower(x) = lower(b.ledger));
    select count(*) into v_left from public.report_pins b
     where b.register_key = r.register_key and b.kind = 'book' and r.pin_hash is null and b.pin_hash is not null;
    return jsonb_build_object(
      'kind', 'report',
      'company', m->>'company',
      'ledger', 'Receipts & Payments',
      'accounts', v_names,
      'left_out', v_left,
      'openings', coalesce((select jsonb_object_agg(o.key, o.value) from jsonb_each(m->'openings') o
                            where lower(public.ezb_clean(o.key)) = any (v_keys)), '{}'::jsonb),
      'rows', coalesce((select jsonb_agg(x) from jsonb_array_elements(m->'rows') x
                        where lower(public.ezb_clean(x->>'ledger')) = any (v_keys)), '[]'::jsonb),
      'generated_at', now());
  end if;
  lk := lower(public.ezb_clean(r.ledger));
  return jsonb_build_object(
    'company', m->>'company',
    'ledger', r.ledger,
    'opening', coalesce((select sum(public.ezb_num(o.value)) from jsonb_each(m->'openings') o
                         where lower(public.ezb_clean(o.key)) = lk), 0),
    'rows', coalesce((select jsonb_agg(x - 'ledger' - 'id') from jsonb_array_elements(m->'rows') x
                      where lower(public.ezb_clean(x->>'ledger')) = lk), '[]'::jsonb),
    'generated_at', now());
end $f$;

-- 4. Settings: each account's choice, plus the report's choice (full-company logins and staff)
create or replace function public.ezb_cashbook_settings(k text)
returns jsonb language plpgsql stable security definer set search_path = public as $f$
declare rep public.report_pins;
begin
  if not public.can_write(k) then raise exception 'Only a full-company login can change cash book settings.' using errcode = '42501'; end if;
  if not public.ezb_pin_allowed(k) then return jsonb_build_object('allowed', false, 'accounts', '[]'::jsonb); end if;
  select * into rep from public.report_pins where register_key = k and kind = 'report';
  return jsonb_build_object('allowed', true,
    'report', jsonb_build_object(
      'mode', case when rep.id is null then 'off' when rep.pin_hash is null then 'open' else 'pin' end,
      'pin_changed_at', rep.pin_changed_at, 'last_opened_at', rep.last_opened_at,
      'locked_until', case when rep.locked_until > now() then rep.locked_until end),
    'accounts', coalesce((
    select jsonb_agg(jsonb_build_object(
             'ledger', l.name,
             'mode', case when p.id is null then 'off' when p.pin_hash is null then 'open' else 'pin' end,
             'pin_changed_at', p.pin_changed_at, 'last_opened_at', p.last_opened_at,
             'locked_until', case when p.locked_until > now() then p.locked_until end) order by lower(l.name))
    from jsonb_array_elements_text(public.ezb_cash_movements(k)->'ledgers') l(name)
    left join public.report_pins p on p.register_key = k and p.kind = 'book' and lower(p.ledger) = lower(l.name)), '[]'::jsonb));
end $f$;

-- 5. Settings: save the report's choice. p_mode: 'off' | 'open' | 'pin'.
--    For 'pin', p_pin is the new PIN; leave it empty to keep the current PIN.
create or replace function public.ezb_cashreport_set(k text, p_mode text, p_pin text default null)
returns text language plpgsql volatile security definer set search_path = public as $f$
declare v_id uuid; v_hash text; v_new boolean := coalesce(p_pin, '') <> '';
begin
  if not public.can_write(k) then raise exception 'Only a full-company login can change cash book settings.' using errcode = '42501'; end if;
  if not public.ezb_pin_allowed(k) then raise exception 'Cash books are not switched on for this company.' using errcode = '42501'; end if;
  if p_mode not in ('off', 'open', 'pin') then raise exception 'Unknown choice %.', p_mode; end if;
  select id, pin_hash into v_id, v_hash from public.report_pins where register_key = k and kind = 'report';

  if p_mode = 'off' then
    delete from public.report_pins where id = v_id;                 -- open reports end at once
    return 'off';
  end if;
  if p_mode = 'pin' then
    if v_new then
      if p_pin !~ '^[0-9]{4}$' then raise exception 'The PIN must be exactly 4 digits.'; end if;
      if p_pin ~ '^(.)\1{3}$' or p_pin in ('1234', '4321', '0123', '9876', '1212', '2580', '1122') then
        raise exception 'That PIN is too easy to guess. Choose another 4 digits.'; end if;
    elsif v_hash is null then
      raise exception 'Type a 4-digit PIN for the Receipts & Payments report.';
    end if;
  end if;

  if v_id is null then
    insert into public.report_pins (token, register_key, ledger, kind, pin_hash, created_by)
    values (translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_'), k, '*', 'report',
            case when p_mode = 'pin' then extensions.crypt(p_pin, extensions.gen_salt('bf', 8)) end, auth.jwt()->>'email');
  elsif p_mode = 'open' then
    update public.report_pins set pin_hash = null, fails = 0, locks = 0, locked_until = null, pin_changed_at = now() where id = v_id;
    delete from public.report_pin_sessions where pin_id = v_id;
  elsif v_new then
    update public.report_pins set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 8)),
      fails = 0, locks = 0, locked_until = null, pin_changed_at = now() where id = v_id;
    delete from public.report_pin_sessions where pin_id = v_id;     -- the old PIN stops working at once
  end if;
  return p_mode;
end $f$;

-- 6. receipts-and-payments login: which cash books (and the report) it may see, and whether each needs a PIN
create or replace function public.ezb_pin_accounts(k text)
returns jsonb language plpgsql stable security definer set search_path = public as $f$
begin
  if not public.ezb_pin_allowed(k) or not public.rp_only(k) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('ledger', case when kind = 'report' then 'Receipts & Payments' else ledger end,
                     'kind', kind, 'token', token, 'pin', pin_hash is not null) order by kind desc, lower(ledger))
                   from public.report_pins where register_key = k), '[]'::jsonb);
end $f$;

-- 7. who may call what (internal helpers: nobody; the rest: signed-in logins, each function checks the role itself)
revoke all on function public.ezb_cash_movements(text), public.ezb_pin_payload(uuid) from public, anon, authenticated;
revoke all on function public.ezb_cashbook_settings(text), public.ezb_cashreport_set(text, text, text),
  public.ezb_pin_accounts(text) from public, anon, authenticated;
grant execute on function public.ezb_cashbook_settings(text), public.ezb_cashreport_set(text, text, text),
  public.ezb_pin_accounts(text) to authenticated;

commit;
