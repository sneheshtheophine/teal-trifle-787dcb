-- Basix v52: annual leave periods (leave start + rejoin date) on timesheets
-- Run AFTER 9 and 11. Safe to run again.
--
-- A leave row (docs, data.type = 'leave') says: labourer X is on annual leave from 'from' up to the day before 'rejoin'.
-- Every day in between shows as Annual leave on the daily sheet and in the monthly register, until he rejoins.
-- Supervisors may record, change and end the leave of THEIR OWN labourers (same rules as their timesheets);
-- the office may do it for anyone. Nobody else can see leave rows.

begin;

-- 1. may this supervisor write this row? timesheets as before, plus leave rows of its own labourers
create or replace function public.ezb_sup_row_ok(k text, p text, d jsonb)
returns boolean language sql stable security definer set search_path = public as $f$
  select case coalesce(d->>'type', '')
    when 'timesheet' then public.ezb_sup_ts_ok(k, p, d)
    when 'leave' then
          lower(coalesce(d->>'supervisor', '')) = public.ezb_sup_email(k)
      and coalesce(d->>'locked', 'false') <> 'true'
      and exists (select 1 from public.docs l
                  where l.register_key = k and l.path = p and l.id = d->>'labourerId'
                    and l.data->>'type' = 'labourer' and coalesce(l.data->>'deleted', 'false') <> 'true'
                    and lower(coalesce(l.data->>'supervisor', '')) = public.ezb_sup_email(k))
    else false end
$f$;

-- 2. supervisor policies now cover leave rows too (read own, add, change; still no delete)
drop policy if exists docs_sup_read on public.docs;
create policy docs_sup_read on public.docs for select to authenticated
  using (public.sup_only(register_key)
         and path = 'data/users/' || public.cid_of(register_key)
         and (data->>'type' = 'project'
              or (data->>'type' in ('labourer', 'timesheet', 'leave') and lower(coalesce(data->>'supervisor', '')) = public.ezb_sup_email(register_key))));

drop policy if exists docs_sup_insert on public.docs;
create policy docs_sup_insert on public.docs for insert to authenticated
  with check (public.sup_only(register_key)
              and path = 'data/users/' || public.cid_of(register_key)
              and public.ezb_sup_row_ok(register_key, path, data));

drop policy if exists docs_sup_update on public.docs;
create policy docs_sup_update on public.docs for update to authenticated
  using (public.sup_only(register_key)
         and path = 'data/users/' || public.cid_of(register_key)
         and data->>'type' in ('timesheet', 'leave')
         and lower(coalesce(data->>'supervisor', '')) = public.ezb_sup_email(register_key)
         and coalesce(data->>'locked', 'false') <> 'true' and coalesce(data->>'approved', 'false') <> 'true')
  with check (public.sup_only(register_key)
              and path = 'data/users/' || public.cid_of(register_key)
              and public.ezb_sup_row_ok(register_key, path, data));

-- 3. every leave row is checked before it is saved, whoever saves it
create or replace function public.ezb_leave_check()
returns trigger language plpgsql set search_path = public as $f$
declare d jsonb := new.data; a date; b date;
begin
  if coalesce(d->>'type', '') <> 'leave' or coalesce(d->>'deleted', 'false') = 'true' then return new; end if;
  if coalesce(d->>'labourerId', '') = '' then raise exception 'Leave: the labourer is missing.' using errcode = '23514'; end if;
  if coalesce(d->>'kind', 'leave') not in ('leave', 'sick', 'unpaid') then raise exception 'Leave: kind "%" is not allowed.', d->>'kind' using errcode = '23514'; end if;
  if coalesce(d->>'from', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or coalesce(d->>'rejoin', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Leave of %: enter the leave start and the rejoin date.', d->>'labourer' using errcode = '23514'; end if;
  begin a := (d->>'from')::date; b := (d->>'rejoin')::date;
  exception when others then raise exception 'Leave of %: a date is not a real date.', d->>'labourer' using errcode = '23514'; end;
  if b <= a then raise exception 'Leave of %: the rejoin date must be after the leave start.', d->>'labourer' using errcode = '23514'; end if;
  if b - a > 400 then raise exception 'Leave of %: more than 400 days.', d->>'labourer' using errcode = '23514'; end if;
  return new;
end $f$;
drop trigger if exists ezb_leave_check on public.docs;
create trigger ezb_leave_check before insert or update on public.docs
  for each row when (new.data->>'type' = 'leave') execute function public.ezb_leave_check();

revoke all on function public.ezb_sup_row_ok(text, text, jsonb) from public, anon;
grant execute on function public.ezb_sup_row_ok(text, text, jsonb) to authenticated;

commit;
