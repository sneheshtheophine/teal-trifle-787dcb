-- Delete company (master register, manager logins only). Keeps a record in company_deletions.
create table if not exists public.company_deletions (
  id bigserial primary key, register_key text not null, name text, counts jsonb, deleted_by uuid, deleted_email text, deleted_at timestamptz not null default now());
alter table public.company_deletions enable row level security;
drop policy if exists company_deletions_read on public.company_deletions;
create policy company_deletions_read on public.company_deletions for select using (public.is_admin());

create or replace function public.ezb_company_counts(k text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $f$
begin
  if not public.is_admin() then raise exception 'Only master logins can see this.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'entries', (select count(*) from docs where register_key = k and path <> 'registry' and coalesce(data->>'type','') not in ('party','item','labourer')),
    'parties', (select count(*) from docs where register_key = k and data->>'type' = 'party'),
    'items', (select count(*) from docs where register_key = k and data->>'type' = 'item'),
    'employees', (select count(*) from docs where register_key = k and data->>'type' = 'labourer'),
    'files', (select count(*) from files where register_key = k),
    'logins', (select count(*) from members where register_key = k),
    'punches', (select count(*) from punches where register_key = k));
end $f$;

create or replace function public.ezb_delete_company(k text, p_name text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $f$
declare v_name text; v_counts jsonb;
begin
  if not exists (select 1 from public.admins where user_id = auth.uid() and role = 'manager') then
    raise exception 'Only a master manager login can delete a company.' using errcode = '42501'; end if;
  select name into v_name from registers where key = k;
  if v_name is null then raise exception 'Company "%" not found.', k; end if;
  if upper(btrim(regexp_replace(coalesce(p_name,''), '\s+', ' ', 'g'))) <> upper(btrim(regexp_replace(v_name, '\s+', ' ', 'g'))) then
    raise exception 'The name typed does not match "%". Nothing was deleted.', v_name; end if;
  v_counts := public.ezb_company_counts(k);
  insert into company_deletions (register_key, name, counts, deleted_by, deleted_email)
    values (k, v_name, v_counts, auth.uid(), (select email from auth.users where id = auth.uid()));
  delete from punch_photos where register_key = k;
  delete from punches where register_key = k;
  delete from punch_pins where register_key = k;
  delete from odoo_links where register_key = k;
  delete from odoo_ts_map where register_key = k;
  delete from tally_sync where register_key = k;
  delete from tally_requests where register_key = k;
  delete from files where register_key = k;
  delete from docs where register_key = k;
  delete from doc_changes where register_key = k;   -- after the docs, so the history written while deleting goes too
  delete from members where register_key = k;
  delete from report_pins where register_key = k;
  delete from registers where key = k;
  return jsonb_build_object('deleted', k, 'name', v_name, 'counts', v_counts);
end $f$;
revoke all on function public.ezb_delete_company(text, text) from public, anon;
grant execute on function public.ezb_delete_company(text, text) to authenticated;
revoke all on function public.ezb_company_counts(text) from public, anon;
grant execute on function public.ezb_company_counts(text) to authenticated;
