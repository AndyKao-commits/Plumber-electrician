-- Every website/LIFF attendance event must include a resolved address.
-- The GPS point and its human-readable address are written in the same transaction.
create or replace function public.clock_in_with_address_atomic(
  p_latitude double precision,
  p_longitude double precision,
  p_label text,
  p_address text
)
returns public.attendance
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_user_org_id();
  v_user_id uuid := auth.uid();
  v_address text := btrim(coalesce(p_address, ''));
  v_label text := btrim(coalesce(p_label, ''));
  v_attendance public.attendance%rowtype;
begin
  if v_user_id is null or v_org_id is null then
    raise exception '尚未登入' using errcode = '42501';
  end if;
  if p_latitude is null or p_longitude is null
     or p_latitude not between -90 and 90
     or p_longitude not between -180 and 180 then
    raise exception '定位座標無效' using errcode = '22023';
  end if;
  if char_length(v_address) not between 2 and 300 then
    raise exception '無法確認目前地址，請確認 GPS 與網路後再試' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.attendance
    where organization_id = v_org_id and user_id = v_user_id and status = 'clocked_in'
  ) then
    raise exception '目前已在上班中，請先下班' using errcode = '23505';
  end if;

  insert into public.attendance (
    organization_id, user_id, status, clock_in_at, latitude, longitude
  ) values (
    v_org_id, v_user_id, 'clocked_in', clock_timestamp(), p_latitude, p_longitude
  )
  returning * into v_attendance;

  insert into public.location_checkins (
    organization_id, user_id, recorded_at, source, label, address,
    latitude, longitude, attendance_id
  ) values (
    v_org_id, v_user_id, v_attendance.clock_in_at, 'web_gps',
    nullif(v_label, ''), v_address, p_latitude, p_longitude, v_attendance.id
  );

  return v_attendance;
end;
$$;

create or replace function public.clock_out_with_address_atomic(
  p_latitude double precision,
  p_longitude double precision,
  p_label text,
  p_address text
)
returns public.attendance
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_user_org_id();
  v_user_id uuid := auth.uid();
  v_address text := btrim(coalesce(p_address, ''));
  v_label text := btrim(coalesce(p_label, ''));
  v_open public.attendance%rowtype;
  v_attendance public.attendance%rowtype;
begin
  if v_user_id is null or v_org_id is null then
    raise exception '尚未登入' using errcode = '42501';
  end if;
  if p_latitude is null or p_longitude is null
     or p_latitude not between -90 and 90
     or p_longitude not between -180 and 180 then
    raise exception '定位座標無效' using errcode = '22023';
  end if;
  if char_length(v_address) not between 2 and 300 then
    raise exception '無法確認目前地址，請確認 GPS 與網路後再試' using errcode = '22023';
  end if;

  select * into v_open
  from public.attendance
  where organization_id = v_org_id and user_id = v_user_id and status = 'clocked_in'
  order by clock_in_at desc
  limit 1
  for update;
  if not found then
    raise exception '目前沒有進行中的班次' using errcode = 'P0002';
  end if;

  -- This insert is intentionally before closing attendance: the existing location guard
  -- only permits locations belonging to an active shift.
  insert into public.location_checkins (
    organization_id, user_id, recorded_at, source, site_id, label, address,
    latitude, longitude, attendance_id
  ) values (
    v_org_id, v_user_id, clock_timestamp(), 'web_gps', v_open.site_id,
    nullif(v_label, ''), v_address, p_latitude, p_longitude, v_open.id
  );

  update public.attendance
  set status = 'clocked_out', clock_out_at = clock_timestamp()
  where id = v_open.id and organization_id = v_org_id and user_id = v_user_id
  returning * into v_attendance;

  return v_attendance;
end;
$$;

revoke all on function public.clock_in_with_address_atomic(double precision, double precision, text, text) from public, anon;
revoke all on function public.clock_out_with_address_atomic(double precision, double precision, text, text) from public, anon;
grant execute on function public.clock_in_with_address_atomic(double precision, double precision, text, text) to authenticated;
grant execute on function public.clock_out_with_address_atomic(double precision, double precision, text, text) to authenticated;
