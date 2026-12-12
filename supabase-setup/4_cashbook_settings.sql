-- Basix / EzyBill4u: cash books for "Receipts and payments only" logins, chosen per account in Settings
-- Run AFTER 2_cash_bank_pin_reports.sql. Supabase → SQL Editor → New query → Run. Safe to run again.
--
-- After this, all enforced here in the database:
--   * In Settings, a FULL-COMPANY login (or Basics Tax staff) chooses for each cash or bank account:
--       Not shown          – the receipts-and-payments login does not see it
--       Shown, no PIN      – the receipts-and-payments login opens it directly
--       Shown, PIN needed  – it must enter that account's own 4-digit PIN
--   * Only a signed-in "Receipts and payments only" login of the company can open these cash books.
--     Full-company logins don't need them (they have Reports → Ledger statement).
--   * Shared links without a login no longer open anything.
--   * 5 wrong PINs lock that cash book (15 minutes, then longer). Changing the PIN or the choice
--     ends every open cash book at once.

begin;

-- a row with no PIN means "Shown, no PIN"; no row means "Not shown"
alter table public.report_pins alter column pin_hash drop not null;

-- the earlier firm-manager-only functions are replaced by the Settings ones below
drop function if exists public.ezb_pin_links(text);
drop function if exists public.ezb_pin_set(text, text, text);
drop function if exists public.ezb_pin_remove(text);

-- 1. Settings: read each cash or bank account's choice (full-company logins and staff)
create or replace function public.ezb_cashbook_settings(k text)
returns jsonb language plpgsql stable security definer set search_path = public as $f$
begin
  if not public.can_write(k) then raise exception 'Only a full-company login can change cash book settings.' using errcode = '42501'; end if;
  if not public.ezb_pin_allowed(k) then return jsonb_build_object('allowed', false, 'accounts', '[]'::jsonb); end if;
  return jsonb_build_object('allowed', true, 'accounts', coalesce((
    select jsonb_agg(jsonb_build_object(
             'ledger', l.name,
             'mode', case when p.id is null then 'off' when p.pin_hash is null then 'open' else 'pin' end,
             'pin_changed_at', p.pin_changed_at, 'last_opened_at', p.last_opened_at,
             'locked_until', case when p.locked_until > now() then p.locked_until end) order by lower(l.name))
    from jsonb_array_elements_text(public.ezb_cash_movements(k)->'ledgers') l(name)
    left join public.report_pins p on p.register_key = k and lower(p.ledger) = lower(l.name)), '[]'::jsonb));
end $f$;

-- 2. Settings: save one account's choice. p_mode: 'off' | 'open' | 'pin'.
--    For 'pin', p_pin is the new PIN; leave it empty to keep the current PIN.
create or replace function public.ezb_cashbook_set(k text, p_ledger text, p_mode text, p_pin text default null)
returns text language plpgsql volatile security definer set search_path = public as $f$
declare v_ledger text; v_id uuid; v_hash text; v_new boolean := coalesce(p_pin, '') <> '';
begin
  if not public.can_write(k) then raise exception 'Only a full-company login can change cash book settings.' using errcode = '42501'; end if;
  if not public.ezb_pin_allowed(k) then raise exception 'Cash books are not switched on for this company.' using errcode = '42501'; end if;
  if p_mode not in ('off', 'open', 'pin') then raise exception 'Unknown choice %.', p_mode; end if;
  select x into v_ledger from jsonb_array_elements_text(public.ezb_cash_movements(k)->'ledgers') x
   where lower(x) = lower(public.ezb_clean(p_ledger)) limit 1;
  if v_ledger is null then raise exception '% is not a cash or bank account of this company.', p_ledger; end if;
  select id, pin_hash into v_id, v_hash from public.report_pins where register_key = k and lower(ledger) = lower(v_ledger);

  if p_mode = 'off' then
    delete from public.report_pins where id = v_id;                 -- open cash books end at once
    return 'off';
  end if;
  if p_mode = 'pin' then
    if v_new then
      if p_pin !~ '^[0-9]{4}$' then raise exception 'The PIN must be exactly 4 digits.'; end if;
      if p_pin ~ '^(.)\1{3}$' or p_pin in ('1234', '4321', '0123', '9876', '1212', '2580', '1122') then
        raise exception 'That PIN is too easy to guess. Choose another 4 digits.'; end if;
    elsif v_hash is null then
      raise exception 'Type a 4-digit PIN for %.', v_ledger;
    end if;
  end if;

  if v_id is null then
    insert into public.report_pins (token, register_key, ledger, pin_hash, created_by)
    values (translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_'), k, v_ledger,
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

-- 3. receipts-and-payments login: which cash books it may see, and whether each needs a PIN
create or replace function public.ezb_pin_accounts(k text)
returns jsonb language plpgsql stable security definer set search_path = public as $f$
begin
  if not public.ezb_pin_allowed(k) or not public.rp_only(k) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('ledger', ledger, 'token', token, 'pin', pin_hash is not null) order by lower(ledger))
                   from public.report_pins where register_key = k), '[]'::jsonb);
end $f$;

-- 4. receipts-and-payments login: open a cash book (PIN checked here when one is set)
create or replace function public.ezb_pin_open(p_token text, p_pin text)
returns jsonb language plpgsql volatile security definer set search_path = public as $f$
declare r public.report_pins; v_sess text; v_exp timestamptz; v_left int;
begin
  delete from public.report_pin_sessions where expires_at < now();
  select * into r from public.report_pins where token = coalesce(p_token, '') for update;
  if not found or not public.ezb_pin_allowed(r.register_key) or not public.rp_only(r.register_key) then
    return jsonb_build_object('ok', false, 'code', 'invalid');      -- outsiders: nothing counted, nothing shown
  end if;
  if r.pin_hash is not null then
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
  end if;
  update public.report_pins set fails = 0, locks = 0, locked_until = null, last_opened_at = now() where id = r.id;
  v_sess := encode(extensions.gen_random_bytes(32), 'hex');
  v_exp := now() + interval '12 hours';
  insert into public.report_pin_sessions (token_hash, pin_id, expires_at)
  values (encode(extensions.digest(v_sess, 'sha256'), 'hex'), r.id, v_exp);
  return jsonb_build_object('ok', true, 'session', v_sess, 'expires_at', v_exp, 'report', public.ezb_pin_payload(r.id));
end $f$;

-- 5. receipts-and-payments login: reload an open cash book (dates, refresh) without the PIN
create or replace function public.ezb_pin_report(p_token text, p_session text)
returns jsonb language plpgsql stable security definer set search_path = public as $f$
declare v_id uuid; v_exp timestamptz;
begin
  select s.pin_id, s.expires_at into v_id, v_exp
  from public.report_pin_sessions s join public.report_pins p on p.id = s.pin_id
  where s.token_hash = encode(extensions.digest(coalesce(p_session, ''), 'sha256'), 'hex')
    and p.token = coalesce(p_token, '') and s.expires_at > now()
    and public.ezb_pin_allowed(p.register_key) and public.rp_only(p.register_key);
  if v_id is null then return jsonb_build_object('ok', false, 'code', 'expired'); end if;
  return jsonb_build_object('ok', true, 'expires_at', v_exp, 'report', public.ezb_pin_payload(v_id));
end $f$;

-- 6. who may call what: signed-in logins only (each function checks the role itself)
revoke all on function public.ezb_cashbook_settings(text), public.ezb_cashbook_set(text, text, text, text),
  public.ezb_pin_accounts(text), public.ezb_pin_open(text, text), public.ezb_pin_report(text, text)
  from public, anon, authenticated;
grant execute on function public.ezb_cashbook_settings(text), public.ezb_cashbook_set(text, text, text, text),
  public.ezb_pin_accounts(text), public.ezb_pin_open(text, text), public.ezb_pin_report(text, text) to authenticated;

-- old shared-link sessions end now
delete from public.report_pin_sessions;

commit;
