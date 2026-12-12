-- Selfie at punch in (per company: Punch settings → "Take a selfie at punch in").
-- Photos are kept in their own table so the punch log stays fast; each is a small JPEG (about 10-20 KB).
-- Photos older than the company's keep period (punch.selfieDays, default 90 days) are removed automatically.
create table if not exists public.punch_photos (
  punch_id bigint primary key references public.punches(id) on delete cascade,
  register_key text not null,
  photo text not null,
  taken_at timestamptz not null default now()
);
create index if not exists punch_photos_reg_at on public.punch_photos (register_key, taken_at);
alter table public.punch_photos enable row level security;
drop policy if exists punch_photos_read on public.punch_photos;
create policy punch_photos_read on public.punch_photos for select using (public.can_read(register_key));

create or replace function public.ezb_punch_info(k text)
 returns jsonb language sql stable security definer set search_path to 'public'
as $function$
  select case when coalesce(d.data->'punch'->>'on', 'false') <> 'true' then jsonb_build_object('on', false)
    else jsonb_build_object('on', true,
      'company', coalesce(nullif(trim(d.data->>'companyName'), ''), (select name from public.registers where key = k)),
      'logo', d.data->'logo',
      'pin', coalesce(d.data->'punch'->>'pin', 'false') = 'true',
      'gps', coalesce(d.data->'punch'->>'gps', 'true') = 'true',
      'offline', coalesce(d.data->'punch'->>'offline', 'false') = 'true',
      'maxAcc', coalesce(nullif(d.data->'punch'->>'maxAcc', '')::int, 300),
      'tasks', coalesce(d.data->'punch'->>'tasks', 'false') = 'true',
      'selfie', coalesce(d.data->'punch'->>'selfie', 'false') = 'true',
      'selfieOut', coalesce(d.data->'punch'->>'selfieOut', 'false') = 'true') end
  from public.docs d where d.register_key = k and d.path = 'registry'
  order by (d.data->>'primary') = 'true' desc nulls last, d.id limit 1
$function$;

-- attaches the selfie to the punch just saved (found by the phone's own random punch id, only within 8 days, only once)
create or replace function public.ezb_punch_photo(k text, p_client_id text, p_photo text)
 returns boolean language plpgsql security definer set search_path to 'public'
as $function$
declare v_id bigint; v_days int;
begin
  if p_client_id is null or length(p_client_id) < 8 then raise exception 'Missing punch id'; end if;
  if p_photo is null or p_photo !~ '^data:image/(jpeg|webp);base64,' then raise exception 'The photo is not a picture'; end if;
  if length(p_photo) > 200000 then raise exception 'The photo is too large'; end if;
  select id into v_id from public.punches where register_key = k and client_id = p_client_id and received_at > now() - interval '8 days' limit 1;
  if v_id is null then raise exception 'Punch not found'; end if;
  insert into public.punch_photos (punch_id, register_key, photo) values (v_id, k, p_photo) on conflict (punch_id) do nothing;
  select coalesce(nullif(d.data->'punch'->>'selfieDays', '')::int, 90) into v_days from public.docs d where d.register_key = k and d.path = 'registry' limit 1;
  delete from public.punch_photos where register_key = k and taken_at < now() - make_interval(days => greatest(coalesce(v_days, 90), 7));
  return true;
end $function$;
grant execute on function public.ezb_punch_photo(text, text, text) to anon, authenticated;
