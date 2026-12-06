-- Approve exactly one pending correction and its attendance in one transaction.
create or replace function public.approve_attendance_correction_atomic(p_correction_id uuid)
returns public.attendance_corrections language plpgsql security definer set search_path=public,pg_temp as $approval$
declare
 c public.attendance_corrections%rowtype;
 a public.attendance%rowtype;
 v_role text := public.current_user_role();
 v_org uuid := public.current_user_org_id();
begin
 if auth.uid() is null or v_org is null or coalesce(v_role,'') not in ('boss','owner','admin') then
  raise exception '無權核准補打卡';
 end if;
 select * into c from public.attendance_corrections where id=p_correction_id and organization_id=v_org for update;
 if not found or c.status <> 'pending' then raise exception '找不到待核准補打卡申請或已處理'; end if;
 if not exists(select 1 from public.profiles p where p.id=c.user_id and p.organization_id=v_org) then raise exception '申請者不屬於目前組織'; end if;
 if c.user_id=auth.uid() and v_role not in ('boss','owner') then raise exception '只有老闆身分可以自行核准自己的補打卡'; end if;
 if c.proposed_clock_out_at is not null and (c.proposed_clock_out_at < c.proposed_clock_in_at or c.proposed_clock_out_at > public.attendance_day_end(c.proposed_clock_in_at)) then raise exception '補打卡時間不可跨日或倒置'; end if;
 if c.proposed_site_id is not null and not exists(select 1 from public.sites where id=c.proposed_site_id and organization_id=v_org) then raise exception '無權存取該工地'; end if;
 if c.attendance_id is not null then
  update public.attendance set clock_in_at=c.proposed_clock_in_at,clock_out_at=c.proposed_clock_out_at,site_id=c.proposed_site_id,
   status=(case when c.proposed_clock_out_at is null then 'clocked_in' else 'clocked_out' end)::public.attendance_status
  where id=c.attendance_id and organization_id=v_org and user_id=c.user_id returning * into a;
  if not found then raise exception '無法更新原出勤紀錄'; end if;
 else
  insert into public.attendance(organization_id,user_id,clock_in_at,clock_out_at,site_id,status,job_type)
  values(v_org,c.user_id,c.proposed_clock_in_at,c.proposed_clock_out_at,c.proposed_site_id,(case when c.proposed_clock_out_at is null then 'clocked_in' else 'clocked_out' end)::public.attendance_status,'project')
  returning * into a;
 end if;
 update public.attendance_corrections set status='approved',effective_clock_in_at=a.clock_in_at,effective_clock_out_at=a.clock_out_at,effective_site_id=a.site_id,reviewed_by=auth.uid(),reviewed_at=now()
 where id=c.id and organization_id=v_org and status='pending' returning * into c;
 if not found then raise exception '核准補打卡失敗'; end if;
 return c;
end $approval$;
revoke all on function public.approve_attendance_correction_atomic(uuid) from public,anon;
grant execute on function public.approve_attendance_correction_atomic(uuid) to authenticated;
notify pgrst,'reload schema';
