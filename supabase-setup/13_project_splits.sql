-- Basix v54: one labourer, several projects in one day (e.g. 2 h on project A, 6 h on project B)
-- Run AFTER 9, 11 and 12. Safe to run again.
--
-- The day stays ONE timesheet row per labourer (attendance, overtime and pay are counted once). When he worked on more
-- than one project, the row carries data.splits = [{projectId, project, hours}, …]; their hours must add up to the day's
-- total (normal + overtime). Odoo gets one timesheet line per project: odoo_ts_map keys those lines "<row id>#<project id>".

begin;

create or replace function public.ezb_timesheet_check()
returns trigger language plpgsql set search_path = public as $f$
declare d jsonb := new.data; h numeric; o1 numeric; o2 numeric; v text; sp jsonb; sum_sp numeric := 0; n int;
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
  -- project lines
  if d ? 'splits' and jsonb_typeof(d->'splits') = 'array' and jsonb_array_length(d->'splits') > 0 then
    n := jsonb_array_length(d->'splits');
    if n > 6 then raise exception 'Timesheet of %: at most 6 projects in one day.', d->>'labourer' using errcode = '23514'; end if;
    for sp in select * from jsonb_array_elements(d->'splits') loop
      if coalesce(sp->>'projectId', '') = '' then raise exception 'Timesheet of %: a project line has no project.', d->>'labourer' using errcode = '23514'; end if;
      if coalesce(sp->>'hours', '') !~ '^[0-9]+(\.[0-9]+)?$' or (sp->>'hours')::numeric <= 0 then
        raise exception 'Timesheet of %: each project line needs its hours.', d->>'labourer' using errcode = '23514'; end if;
      sum_sp := sum_sp + (sp->>'hours')::numeric;
    end loop;
    if abs(sum_sp - (h + o1 + o2)) > 0.01 then
      raise exception 'Timesheet of % on %: the project hours (%) must add up to the day''s hours (%).', d->>'labourer', d->>'date', sum_sp, h + o1 + o2 using errcode = '23514'; end if;
  end if;
  return new;
end $f$;

-- Odoo badges: a project line's link is "<row id>#<project id>"
create or replace function public.ezb_odoo_ts_status(k text, p_date text)
returns table (doc_id text, line_id integer, error text, sent_at timestamptz)
language sql stable security definer set search_path = public as $f$
  select m.doc_id, m.line_id, m.error, m.sent_at
  from public.odoo_ts_map m
  join public.docs d on d.register_key = m.register_key and d.id = split_part(m.doc_id, '#', 1) and d.path = 'data/users/' || public.cid_of(k)
  where m.register_key = k and d.data->>'date' = p_date
    and (public.can_read(k)
         or (public.sup_only(k) and lower(coalesce(d.data->>'supervisor', '')) = public.ezb_sup_email(k)))
$f$;

commit;
