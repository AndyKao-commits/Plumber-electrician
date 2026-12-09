-- Atomic membership replacement and attendance-site history. Keep existing role
-- semantics: only boss-like manages memberships; assigned staff may choose sites.
create or replace function public.set_site_members_atomic(p_site_id uuid,p_user_ids uuid[])
returns uuid language plpgsql security definer set search_path=public,pg_temp as $members$
declare
 v_actor uuid := auth.uid();
 v_org uuid := public.current_user_org_id();
 v_actor_name text;
 v_before uuid[];
 v_after uuid[];
begin
 if v_actor is null or v_org is null or not public.current_user_is_boss_like() then
  raise exception '僅管理員可設定工地權限' using errcode='42501';
 end if;
 select name into v_actor_name from public.profiles where id=v_actor and organization_id=v_org and coalesce(account_status,'active')='active';
 if not found then raise exception '無權設定工地權限' using errcode='42501'; end if;
 if p_user_ids is null or array_position(p_user_ids,null) is not null then raise exception '成員資料無效'; end if;
 perform 1 from public.sites where id=p_site_id and organization_id=v_org for update;
 if not found then raise exception '無權存取此工地' using errcode='42501'; end if;
 select coalesce(array_agg(distinct u order by u),array[]::uuid[]) into v_after from unnest(p_user_ids) as t(u);
 if exists(select 1 from unnest(v_after) u where not exists(select 1 from public.profiles p where p.id=u and p.organization_id=v_org))
 or exists(select 1 from public.site_members m where m.site_id=p_site_id and m.organization_id is distinct from v_org)
 then raise exception '成員不屬於目前組織' using errcode='42501'; end if;
 select coalesce(array_agg(user_id order by user_id),array[]::uuid[]) into v_before from public.site_members where site_id=p_site_id;
 delete from public.site_members where site_id=p_site_id and organization_id=v_org and not(user_id=any(v_after));
 insert into public.site_members(organization_id,site_id,user_id,created_by)
 select v_org,p_site_id,u,v_actor from unnest(v_after) as t(u)
 on conflict(site_id,user_id) do nothing;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(v_org,'permission.update',v_actor,v_actor_name,'site_members',p_site_id::text,
  jsonb_build_object('userIds',v_before)::text,jsonb_build_object('userIds',v_after)::text,'ok');
 return p_site_id;
end $members$;
revoke all on function public.set_site_members_atomic(uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.set_site_members_atomic(uuid,uuid[]) to authenticated;
revoke insert,update,delete on public.site_members from public,anon,authenticated;
create policy v11_site_members_no_direct_insert on public.site_members as restrictive for insert to authenticated with check(false);
create policy v11_site_members_no_direct_update on public.site_members as restrictive for update to authenticated using(false) with check(false);
create policy v11_site_members_no_direct_delete on public.site_members as restrictive for delete to authenticated using(false);

-- Only the two role-scoped entry points can call this shared transaction.
create or replace function private.assign_attendance_site_internal(p_user_id uuid,p_org_id uuid,p_site_id uuid,p_expected_attendance_id uuid)
returns public.attendance language plpgsql security invoker set search_path=public,pg_temp as $assignment$
declare
 v_profile public.profiles%rowtype;
 v_site public.sites%rowtype;
 v_att public.attendance%rowtype;
 v_time timestamptz;
begin
 select * into v_profile from public.profiles where id=p_user_id and organization_id=p_org_id and coalesce(account_status,'active')='active';
 if not found then raise exception '無權登記工地' using errcode='42501'; end if;
 -- Lock parent first, matching atomic site deletion and membership replacement.
 select * into v_site from public.sites where id=p_site_id and organization_id=p_org_id for update;
 if not found then raise exception '無權存取此工地' using errcode='42501'; end if;
 if not (coalesce(v_profile.role::text,'') in ('boss','owner','admin') or coalesce(v_profile.access_template,'') in ('owner','admin'))
  and exists(select 1 from public.site_members where organization_id=p_org_id)
  and not exists(select 1 from public.site_members where organization_id=p_org_id and site_id=p_site_id and user_id=p_user_id)
 then raise exception '無權存取此工地' using errcode='42501'; end if;
 select * into v_att from public.attendance where organization_id=p_org_id and user_id=p_user_id and status='clocked_in' for update;
 if not found or (p_expected_attendance_id is not null and v_att.id is distinct from p_expected_attendance_id)
 or v_att.clock_out_at is not null or (v_att.clock_in_at at time zone 'Asia/Taipei')::date is distinct from (clock_timestamp() at time zone 'Asia/Taipei')::date
 then raise exception '請先上班再選擇工地'; end if;
 v_time:=clock_timestamp();
 update public.attendance set site_id=p_site_id,job_type='project' where id=v_att.id returning * into v_att;
 if not found then raise exception '無法更新目前工地'; end if;
 insert into public.location_checkins(organization_id,user_id,recorded_at,source,site_id,label,attendance_id)
 values(p_org_id,p_user_id,v_time,'attendance_site',p_site_id,v_site.name,v_att.id);
 return v_att;
end $assignment$;
revoke all on function private.assign_attendance_site_internal(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
create or replace function public.assign_attendance_site_atomic(p_site_id uuid)
returns public.attendance language plpgsql security definer set search_path=public,pg_temp as $web$
begin
 if auth.uid() is null or public.current_user_org_id() is null then raise exception '尚未登入' using errcode='42501'; end if;
 return private.assign_attendance_site_internal(auth.uid(),public.current_user_org_id(),p_site_id,null);
end $web$;
revoke all on function public.assign_attendance_site_atomic(uuid) from public,anon,authenticated,service_role;
grant execute on function public.assign_attendance_site_atomic(uuid) to authenticated;

-- LINE uses a verified webhook identity, not an arbitrary client-supplied user ID.
create or replace function public.assign_attendance_site_line_atomic(p_user_id uuid,p_org_id uuid,p_site_id uuid,p_expected_attendance_id uuid)
returns public.attendance language plpgsql security definer set search_path=public,pg_temp as $line$
begin
 if p_expected_attendance_id is null then raise exception '缺少原始出勤班次'; end if;
 return private.assign_attendance_site_internal(p_user_id,p_org_id,p_site_id,p_expected_attendance_id);
end $line$;
revoke all on function public.assign_attendance_site_line_atomic(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.assign_attendance_site_line_atomic(uuid,uuid,uuid,uuid) to service_role;

-- Prevent raw browser UPDATE from bypassing the visit transaction; server-side
-- correction RPC and trusted maintenance retain their existing behavior.
create or replace function public.guard_direct_attendance_site_change()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $guard$
begin
 if current_user='authenticated' and new.site_id is distinct from old.site_id then
  raise exception '工地指派必須使用正式交易' using errcode='42501';
 end if;
 return new;
end $guard$;
revoke all on function public.guard_direct_attendance_site_change() from public,anon,authenticated;
create trigger trg_guard_direct_attendance_site_change before update of site_id on public.attendance
for each row execute function public.guard_direct_attendance_site_change();
notify pgrst,'reload schema';
