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

-- Independent location deletion does not change attendance assignment, times,
-- salary or other location records. Explicit manager preview and confirmation.
create or replace function public.get_location_checkin_delete_preview(p_location_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $preview$
declare v_row public.location_checkins%rowtype;
begin
 if auth.uid() is null or public.current_user_org_id() is null or not coalesce(public.current_user_is_boss_like(),false)
 then raise exception '無權刪除施工地點紀錄' using errcode='42501'; end if;
 select * into v_row from public.location_checkins where id=p_location_id and organization_id=public.current_user_org_id();
 if not found then raise exception '找不到地點紀錄或無權操作' using errcode='42501'; end if;
 return jsonb_build_object('id',v_row.id,'userId',v_row.user_id,'attendanceId',v_row.attendance_id,
 'siteId',v_row.site_id,'recordedAt',v_row.recorded_at,'source',v_row.source,'revision',md5(to_jsonb(v_row)::text));
end $preview$;
create or replace function public.delete_location_checkin_confirmed(p_location_id uuid,p_preview jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $delete$
declare v_row public.location_checkins%rowtype; v_preview jsonb;
begin
 if auth.uid() is null or public.current_user_org_id() is null or not coalesce(public.current_user_is_boss_like(),false)
 then raise exception '無權刪除施工地點紀錄' using errcode='42501'; end if;
 select * into v_row from public.location_checkins where id=p_location_id and organization_id=public.current_user_org_id() for update;
 if not found then raise exception '找不到地點紀錄或無權操作' using errcode='42501'; end if;
 v_preview:=public.get_location_checkin_delete_preview(p_location_id);
 if p_preview is distinct from v_preview then raise exception '地點紀錄已變更，請重新確認'; end if;
 delete from public.location_checkins where id=v_row.id and organization_id=v_row.organization_id;
 if not found then raise exception '地點紀錄刪除未完成'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select v_row.organization_id,'location_checkin.delete',auth.uid(),p.name,'location_checkin',v_row.id::text,
  (v_preview-'revision')::text,'ok' from public.profiles p where p.id=auth.uid() and p.organization_id=v_row.organization_id;
 if not found then raise exception '地點刪除稽核未完成'; end if;
 return v_preview;
end $delete$;
revoke all on function public.get_location_checkin_delete_preview(uuid),public.delete_location_checkin_confirmed(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.get_location_checkin_delete_preview(uuid),public.delete_location_checkin_confirmed(uuid,jsonb) to authenticated;
drop policy if exists v11_location_no_direct_delete on public.location_checkins;
create policy v11_location_no_direct_delete on public.location_checkins as restrictive for delete to authenticated using(false);
notify pgrst,'reload schema';
