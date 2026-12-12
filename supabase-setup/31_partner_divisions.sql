-- Partner divisions: one company (one licence, one TRN) whose partners keep separate books inside it.
-- Company settings: partnerMode = true, partners = [{code, name}].
-- Logins: role 'partner' (members.partner = code) sees and enters only its own partner's entries, plus shared 50/50 costs;
--         role 'auditor' sees everything and can change nothing.
alter table public.members add column if not exists partner text;
alter table public.members drop constraint if exists members_role_check;
alter table public.members add constraint members_role_check check (role = any ('{contributor,plate,receipts,supervisor,van,leads,partner,auditor}'::text[]));
alter table public.members drop constraint if exists members_partner_check;
alter table public.members add constraint members_partner_check check ((role = 'partner') = (partner is not null));

create or replace function public.partner_of(k text) returns text language sql stable security definer set search_path to 'public'
as $$ select partner from public.members where register_key = k and user_id = auth.uid() and role = 'partner' $$;
create or replace function public.partner_mode(k text) returns boolean language sql stable security definer set search_path to 'public'
as $$ select coalesce((select (data->>'partnerMode') = 'true' from public.docs where register_key = k and path = 'registry' and id = public.cid_of(k)), false) $$;

-- full reading is not for partner logins (they get their own policies below); auditors read everything
create or replace function public.can_read(k text) returns boolean language sql stable security definer set search_path to 'public'
as $$ select public.is_admin() or coalesce(public.member_role(k) not in ('leads', 'van', 'plate', 'receipts', 'supervisor', 'partner'), false) $$;

drop policy if exists docs_partner_read on public.docs;
create policy docs_partner_read on public.docs for select using (
  public.partner_of(register_key) is not null and (path = 'registry' or (path like 'data/users/%' and (data->>'partner' = public.partner_of(register_key) or data->>'split' = '50'
     or (data->>'type' in ('party','item') and coalesce(data->>'partner','') = '')))));
drop policy if exists docs_partner_insert on public.docs;
create policy docs_partner_insert on public.docs for insert with check (
  public.partner_of(register_key) is not null and path like 'data/users/%' and data->>'partner' = public.partner_of(register_key));
drop policy if exists docs_partner_update on public.docs;
create policy docs_partner_update on public.docs for update using (
  public.partner_of(register_key) is not null and path like 'data/users/%' and data->>'partner' = public.partner_of(register_key))
  with check (public.partner_of(register_key) is not null and path like 'data/users/%' and data->>'partner' = public.partner_of(register_key));
drop policy if exists docs_partner_delete on public.docs;
create policy docs_partner_delete on public.docs for delete using (
  public.partner_of(register_key) is not null and path like 'data/users/%' and data->>'partner' = public.partner_of(register_key));

drop policy if exists files_partner_read on public.files;
create policy files_partner_read on public.files for select using (public.partner_of(register_key) is not null and exists (
  select 1 from public.docs d where d.register_key = files.register_key and files.path = d.path || '/' || d.id || '/files'
    and (d.data->>'partner' = public.partner_of(files.register_key) or d.data->>'split' = '50')));
drop policy if exists files_partner_insert on public.files;
create policy files_partner_insert on public.files for insert with check (public.partner_of(register_key) is not null and exists (
  select 1 from public.docs d where d.register_key = files.register_key and files.path = d.path || '/' || d.id || '/files'
    and d.data->>'partner' = public.partner_of(files.register_key)));
drop policy if exists files_partner_write on public.files;
create policy files_partner_write on public.files for update using (public.partner_of(register_key) is not null and exists (
  select 1 from public.docs d where d.register_key = files.register_key and files.path = d.path || '/' || d.id || '/files'
    and d.data->>'partner' = public.partner_of(files.register_key)));

drop policy if exists doc_changes_partner_read on public.doc_changes;
create policy doc_changes_partner_read on public.doc_changes for select using (public.partner_of(register_key) is not null and exists (
  select 1 from public.docs d where d.register_key = doc_changes.register_key and d.path = doc_changes.path and d.id = doc_changes.doc_id
    and d.data->>'partner' = public.partner_of(doc_changes.register_key)));

-- stamp the partner from the login; an office login must choose one; one number series across both partners
create or replace function public.ezb_partner_guard() returns trigger language plpgsql security definer set search_path to 'public'
as $f$
declare v text; t text := coalesce(new.data->>'type', ''); n text; pre text; dig text; mx int;
begin
  if new.path not like 'data/users/%' then return new; end if;
  v := public.partner_of(new.register_key);
  if v is not null then
    new.data := jsonb_set(new.data, '{partner}', to_jsonb(v));
  elsif t in ('sales','purchase','receipt','payment','journal','contra','quotation') and coalesce(new.data->>'deleted','false') <> 'true'
        and coalesce(new.data->>'partner','') = '' and public.partner_mode(new.register_key) then
    raise exception 'Choose the partner for this entry.' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' and t in ('sales','receipt','payment','journal','contra','quotation') and coalesce(new.data->>'number','') <> ''
     and public.partner_mode(new.register_key) then
    n := new.data->>'number';
    if exists (select 1 from public.docs where register_key = new.register_key and path = new.path and id <> new.id and data->>'type' = t and data->>'number' = n) then
      pre := regexp_replace(n, '\d+$', ''); dig := substring(n from '(\d+)$');
      select coalesce(max((substring(data->>'number' from '(\d+)$'))::int), 0) into mx from public.docs
        where register_key = new.register_key and path = new.path and data->>'type' = t and left(data->>'number', length(pre)) = pre and substring(data->>'number' from length(pre) + 1) ~ '^\d+$';
      new.data := jsonb_set(new.data, '{number}', to_jsonb(pre || lpad((mx + 1)::text, greatest(length(coalesce(dig, '')), 1), '0')));
    end if;
  end if;
  return new;
end $f$;
drop trigger if exists ezb_partner_guard on public.docs;
create trigger ezb_partner_guard before insert or update on public.docs for each row execute function public.ezb_partner_guard();

-- manager gives partner / auditor logins
create or replace function public.ezb_grant_partner(p_email text, p_register text, p_partner text) returns void language plpgsql security definer set search_path to 'public', 'auth'
as $f$
declare v_uid uuid;
begin
  if not public.is_manager() then raise exception 'Only the firm owner can give access.' using errcode = '42501'; end if;
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email)) limit 1;
  if v_uid is null then raise exception 'No login for % yet.', p_email; end if;
  if p_partner is null or p_partner = '' then
    insert into public.members (register_key, user_id, email, role) values (p_register, v_uid, lower(trim(p_email)), 'auditor')
    on conflict (register_key, user_id) do update set email = excluded.email, role = 'auditor', partner = null, van = null, ownership = null;
  else
    insert into public.members (register_key, user_id, email, role, partner) values (p_register, v_uid, lower(trim(p_email)), 'partner', p_partner)
    on conflict (register_key, user_id) do update set email = excluded.email, role = 'partner', partner = excluded.partner, van = null, ownership = null;
  end if;
end $f$;
revoke all on function public.ezb_grant_partner(text, text, text) from public, anon;
grant execute on function public.ezb_grant_partner(text, text, text) to authenticated;
