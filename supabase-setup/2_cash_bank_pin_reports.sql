-- Basix / EzyBill4u: PIN-protected cash and bank reports (one 4-digit PIN per account)
-- ALREADY INSTALLED. If you ever run this file again, run 4_cashbook_settings.sql straight after it.
-- Project wisiuxifafojayhacbbc. Run once in Supabase → SQL Editor → New query → Run.
-- Safe to run again: every statement replaces what it creates.
--
-- How it works, all enforced inside the database:
--   * The firm manager sets a 4-digit PIN for ONE cash or bank account of ONE company. That creates a
--     link https://ezybill4u.netlify.app/p/<random code>. The random code (128 bits) cannot be guessed.
--   * Whoever has the link AND the PIN sees that one account's statement only: date, number, party,
--     description, money in, money out and balance. Nothing else of the company, and no other account.
--   * Only accounts the books treat as cash or bank can get a PIN (checked here, not in the browser).
--   * The PIN is stored scrambled (bcrypt). It is checked here, never in the browser.
--   * 5 wrong PINs lock the link: 15 minutes, then 30, 60 … up to 24 hours per lock.
--   * A correct PIN opens the report for 12 hours on that device, then asks again.
--   * Changing or removing a PIN ends every open session at once.
--   * PIN links are switched on for Al Najah Pipeline Installation LLC (alnajah) only. To add another
--     company later, add its short name in ezb_pin_allowed below and run this file again.
-- Nobody gets access from running this file. Links are created one at a time in the app.

begin;

-- 1. tables (no RLS policies: browsers can never read them directly, only through the functions below)
create table if not exists public.report_pins (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  register_key text not null references public.registers(key) on delete cascade,
  ledger text not null,
  pin_hash text not null,
  fails int not null default 0,
  locks int not null default 0,
  locked_until timestamptz,
  created_by text,
  created_at timestamptz not null default now(),
  pin_changed_at timestamptz not null default now(),
  last_opened_at timestamptz
);
create unique index if not exists report_pins_one_per_account on public.report_pins (register_key, lower(ledger));

create table if not exists public.report_pin_sessions (
  token_hash text primary key,
  pin_id uuid not null references public.report_pins(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists report_pin_sessions_pin on public.report_pin_sessions (pin_id);

alter table public.report_pins enable row level security;
alter table public.report_pin_sessions enable row level security;
revoke all on public.report_pins, public.report_pin_sessions from anon, authenticated;

-- 1b. which companies may have PIN links (enforced in every function below)
create or replace function public.ezb_pin_allowed(k text)
returns boolean language sql immutable set search_path = public as $f$
  select coalesce(k, '') in ('alnajah')
$f$;

-- 2. cash and bank movements of a company (same rules as the receipts-and-payments cash book).
--    Internal: only the functions below may call it.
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
    'rows', coalesce((select jsonb_agg(jsonb_build_object('type', t, 'date', date, 'number', number,
              'party', party, 'description', description, 'ledger', ledger, 'amount', amount)
              order by date nulls first, t, number, id) from rows), '[]'::jsonb))
  into res;
  return res;
end $f$;

-- 3. what one PIN link may show: its own account only
create or replace function public.ezb_pin_payload(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $f$
declare r public.report_pins; m jsonb; lk text;
begin
  select * into r from public.report_pins where id = p_id;
  if not found or not public.ezb_pin_allowed(r.register_key) then return null; end if;
  m := public.ezb_cash_movements(r.register_key);
  lk := lower(public.ezb_clean(r.ledger));
  return jsonb_build_object(
    'company', m->>'company',
    'ledger', r.ledger,
    'opening', coalesce((select sum(public.ezb_num(o.value)) from jsonb_each(m->'openings') o
                         where lower(public.ezb_clean(o.key)) = lk), 0),
    'rows', coalesce((select jsonb_agg(x - 'ledger') from jsonb_array_elements(m->'rows') x
                      where lower(public.ezb_clean(x->>'ledger')) = lk), '[]'::jsonb),
    'generated_at', now());
end $f$;

-- 4. manager and staff: list a company's cash and bank accounts and their PIN links
create or replace function public.ezb_pin_links(k text)
returns jsonb language plpgsql stable security definer set search_path = public as $f$
begin
  if not public.is_admin() then raise exception 'Only Basics Tax staff can see report links.' using errcode = '42501'; end if;
  if not public.ezb_pin_allowed(k) then
    return jsonb_build_object('allowed', false, 'ledgers', '[]'::jsonb, 'links', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'allowed', true,
    'ledgers', public.ezb_cash_movements(k)->'ledgers',
    'links', coalesce((select jsonb_agg(jsonb_build_object('token', token, 'ledger', ledger, 'created_at', created_at,
                'created_by', created_by, 'pin_changed_at', pin_changed_at, 'last_opened_at', last_opened_at,
                'locked_until', case when locked_until > now() then locked_until end) order by lower(ledger))
              from public.report_pins where register_key = k), '[]'::jsonb));
end $f$;

-- 5. manager: set or change the PIN of one account (creates the link the first time)
create or replace function public.ezb_pin_set(k text, p_ledger text, p_pin text)
returns text language plpgsql volatile security definer set search_path = public as $f$
declare v_ledger text; v_token text; v_id uuid;
begin
  if not public.is_manager() then raise exception 'Only the firm owner can set report PINs.' using errcode = '42501'; end if;
  if not public.ezb_pin_allowed(k) then raise exception 'PIN report links are not switched on for this company.' using errcode = '42501'; end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4}$' then raise exception 'The PIN must be exactly 4 digits.'; end if;
  if p_pin ~ '^(.)\1{3}$' or p_pin in ('1234', '4321', '0123', '9876', '1212', '2580', '1122') then
    raise exception 'That PIN is too easy to guess. Choose another 4 digits.'; end if;
  select x #>> '{}' into v_ledger from jsonb_array_elements(public.ezb_cash_movements(k)->'ledgers') x
   where lower(x #>> '{}') = lower(public.ezb_clean(p_ledger)) limit 1;
  if v_ledger is null then raise exception '% is not a cash or bank account of this company.', p_ledger; end if;

  select id, token into v_id, v_token from public.report_pins where register_key = k and lower(ledger) = lower(v_ledger);
  if v_id is null then
    v_token := translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_');
    insert into public.report_pins (token, register_key, ledger, pin_hash, created_by)
    values (v_token, k, v_ledger, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), auth.jwt()->>'email');
  else
    update public.report_pins set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 8)),
      fails = 0, locks = 0, locked_until = null, pin_changed_at = now() where id = v_id;
    delete from public.report_pin_sessions where pin_id = v_id;     -- old PIN stops working everywhere
  end if;
  return v_token;
end $f$;

-- 6. manager: remove a link (its sessions end at once)
create or replace function public.ezb_pin_remove(p_token text)
returns void language plpgsql volatile security definer set search_path = public as $f$
begin
  if not public.is_manager() then raise exception 'Only the firm owner can remove report links.' using errcode = '42501'; end if;
  delete from public.report_pins where token = p_token;
end $f$;

-- 7. anyone with the link: try a PIN. Returns {ok, ...}; never raises after counting a wrong try,
--    so the count is always saved.
create or replace function public.ezb_pin_open(p_token text, p_pin text)
returns jsonb language plpgsql volatile security definer set search_path = public as $f$
declare r public.report_pins; v_sess text; v_exp timestamptz; v_left int;
begin
  delete from public.report_pin_sessions where expires_at < now();
  select * into r from public.report_pins where token = coalesce(p_token, '') for update;
  if not found or not public.ezb_pin_allowed(r.register_key) then return jsonb_build_object('ok', false, 'code', 'invalid'); end if;
  if r.locked_until is not null and r.locked_until > now() then
    return jsonb_build_object('ok', false, 'code', 'locked', 'locked_until', r.locked_until);
  end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4}$' or extensions.crypt(p_pin, r.pin_hash) <> r.pin_hash then
    if r.fails + 1 >= 5 then
      update public.report_pins set fails = 0, locks = r.locks + 1,
        locked_until = now() + least(interval '15 minutes' * power(2, least(r.locks, 10)), interval '24 hours')
      where id = r.id returning locked_until into v_exp;
      return jsonb_build_object('ok', false, 'code', 'locked', 'locked_until', v_exp);
    end if;
    update public.report_pins set fails = r.fails + 1 where id = r.id;
    v_left := 5 - (r.fails + 1);
    return jsonb_build_object('ok', false, 'code', 'wrong', 'tries_left', v_left);
  end if;
  update public.report_pins set fails = 0, locks = 0, locked_until = null, last_opened_at = now() where id = r.id;
  v_sess := encode(extensions.gen_random_bytes(32), 'hex');
  v_exp := now() + interval '12 hours';
  insert into public.report_pin_sessions (token_hash, pin_id, expires_at)
  values (encode(extensions.digest(v_sess, 'sha256'), 'hex'), r.id, v_exp);
  return jsonb_build_object('ok', true, 'session', v_sess, 'expires_at', v_exp, 'report', public.ezb_pin_payload(r.id));
end $f$;

-- 8. an open session: fetch the report again (refresh, change dates) without the PIN
create or replace function public.ezb_pin_report(p_token text, p_session text)
returns jsonb language plpgsql stable security definer set search_path = public as $f$
declare v_id uuid; v_exp timestamptz;
begin
  select s.pin_id, s.expires_at into v_id, v_exp
  from public.report_pin_sessions s join public.report_pins p on p.id = s.pin_id
  where s.token_hash = encode(extensions.digest(coalesce(p_session, ''), 'sha256'), 'hex')
    and p.token = coalesce(p_token, '') and s.expires_at > now() and public.ezb_pin_allowed(p.register_key);
  if v_id is null then return jsonb_build_object('ok', false, 'code', 'expired'); end if;
  return jsonb_build_object('ok', true, 'expires_at', v_exp, 'report', public.ezb_pin_payload(v_id));
end $f$;

-- 9. who may call what (Supabase grants new functions to everyone by default, so revoke first)
revoke all on function public.ezb_pin_allowed(text) from public, anon, authenticated;
revoke all on function public.ezb_cash_movements(text), public.ezb_pin_payload(uuid), public.ezb_pin_links(text),
  public.ezb_pin_set(text, text, text), public.ezb_pin_remove(text), public.ezb_pin_open(text, text),
  public.ezb_pin_report(text, text) from public, anon, authenticated;
grant execute on function public.ezb_pin_links(text), public.ezb_pin_set(text, text, text),
  public.ezb_pin_remove(text) to authenticated;
grant execute on function public.ezb_pin_open(text, text), public.ezb_pin_report(text, text) to anon, authenticated;

commit;
