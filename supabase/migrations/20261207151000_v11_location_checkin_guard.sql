-- Validate all location insert paths, including LINE service-role writes.
create or replace function public.guard_location_checkin_insert()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare a public.attendance%rowtype;
begin
 if new.attendance_id is null then raise exception '請先上班打卡，再紀錄施工地點'; end if;
 select * into a from public.attendance where id=new.attendance_id for update;
 if not found or a.user_id is distinct from new.user_id or a.organization_id is distinct from new.organization_id then
  raise exception '施工地點與出勤班次不一致';
 end if;
 if a.status <> 'clocked_in' or (a.clock_in_at at time zone 'Asia/Taipei')::date <> (now() at time zone 'Asia/Taipei')::date then
  raise exception '請先上班打卡，再紀錄施工地點';
 end if;
 if new.recorded_at > clock_timestamp() or new.recorded_at < a.clock_in_at or (new.recorded_at at time zone 'Asia/Taipei')::date <> (a.clock_in_at at time zone 'Asia/Taipei')::date then
  raise exception '地點時間不屬於目前班次';
 end if;
 if new.site_id is not null and not exists(select 1 from public.sites s where s.id=new.site_id and s.organization_id=new.organization_id) then raise exception '工地不屬於目前組織'; end if;
 if (new.latitude is null) <> (new.longitude is null) or new.latitude not between -90 and 90 or new.longitude not between -180 and 180 then raise exception '定位座標無效'; end if;
 if new.source in ('web_gps','line_location') and new.latitude is not null and exists(
   select 1 from public.location_checkins l where l.attendance_id=a.id
    and l.user_id=new.user_id and l.organization_id=new.organization_id
    and l.source in ('web_gps','line_location')
    and l.recorded_at between new.recorded_at-interval '60 seconds' and new.recorded_at+interval '60 seconds'
    and abs(l.latitude-new.latitude)<0.0001 and abs(l.longitude-new.longitude)<0.0001
 ) then raise exception '短時間內已有相同定位紀錄，無須重複登錄'; end if;
 return new;
end; $$;
revoke all on function public.guard_location_checkin_insert() from public,anon,authenticated;
drop trigger if exists trg_zz_guard_location_checkin_insert on public.location_checkins;
create trigger trg_zz_guard_location_checkin_insert before insert on public.location_checkins
for each row execute function public.guard_location_checkin_insert();
