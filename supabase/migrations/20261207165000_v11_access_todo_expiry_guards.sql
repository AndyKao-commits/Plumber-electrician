-- V1.1: preserve existing RPC signatures; no historical data deletion.
CREATE OR REPLACE FUNCTION public.boss_set_member_access(p_target_user_id uuid, p_role_group_name text, p_access_template text, p_finance_authorized boolean, p_role_group_id uuid DEFAULT NULL::uuid, p_features jsonb DEFAULT NULL::jsonb, p_permission_overrides jsonb DEFAULT NULL::jsonb)
 RETURNS profiles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor_role text;
  v_actor_org uuid;
  v_row public.profiles;
  v_before public.profiles;
  v_name text;
  v_previous_bypass text;
begin
  v_actor_role := public.current_user_role()::text;
  v_actor_org := public.current_user_org_id();
  if auth.uid() is null or not public.current_user_is_boss_like() or v_actor_org is null then
    raise exception '僅老闆可設定權限';
  end if;
  if p_access_template is null or p_access_template not in ('owner', 'admin', 'member') then
    raise exception '身分模板無效';
  end if;
  -- owner template = 等同老闆營運權限（profiles.role 仍為 employee）

  select * into v_row from public.profiles where id = p_target_user_id for update;
  if not found then
    raise exception '找不到使用者';
  end if;
  if v_row.organization_id is distinct from v_actor_org then
    raise exception '不得跨組織設定';
  end if;
  if v_row.role::text in ('boss', 'owner') then
    raise exception '不可變更老闆帳號的身分組';
  end if;

  if p_role_group_id is not null and not exists(select 1 from public.org_role_groups where id=p_role_group_id and organization_id=v_actor_org) then
    raise exception '身分組不屬於目前組織';
  end if;
  v_before:=v_row;
  select name into v_name from public.profiles where id=auth.uid() and organization_id=v_actor_org and coalesce(account_status,'active')='active';
  if not found then raise exception '管理員帳號未啟用'; end if;
  v_previous_bypass:=current_setting('app.allow_privileged_profile_update',true);
  perform set_config('app.allow_privileged_profile_update', 'on', true);

  update public.profiles
  set
    role_group_name = nullif(trim(p_role_group_name), ''),
    role_group_id = p_role_group_id,
    access_template = p_access_template,
    finance_authorized = (p_access_template = 'owner'),
    features = p_features,
    permission_overrides = p_permission_overrides
  where id = p_target_user_id
  returning * into v_row;

  perform set_config('app.allow_privileged_profile_update',coalesce(v_previous_bypass,''),true);
  insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
  values(v_actor_org,'permission.update',auth.uid(),v_name,'profile',p_target_user_id::text,
    jsonb_build_object('access_template',v_before.access_template,'role_group_id',v_before.role_group_id,'role_group_name',v_before.role_group_name,'finance_authorized',v_before.finance_authorized,'features',v_before.features,'permission_overrides',v_before.permission_overrides)::text,
    jsonb_build_object('access_template',v_row.access_template,'role_group_id',v_row.role_group_id,'role_group_name',v_row.role_group_name,'finance_authorized',v_row.finance_authorized,'features',v_row.features,'permission_overrides',v_row.permission_overrides)::text,'ok');
  return v_row;
end;
$function$;

-- Profile updates through the existing browser API keep audit in the same transaction.
-- Never copy contact details, birthdays, or profile notes into the audit table.
create or replace function public.guard_audit_profile_update()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $profile$
declare v_name text; v_changed text[];
begin
 if current_user<>'authenticated' then return new; end if;
 if new.account_status is distinct from old.account_status and not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可停用帳號' using errcode='42501'; end if;
 if old.hired_at is not null and new.hired_at is distinct from old.hired_at and not coalesce(public.current_user_is_boss_like(),false) then raise exception '到職日已鎖定，僅管理員可修改' using errcode='42501'; end if;
 select array_agg(k order by k) into v_changed from jsonb_object_keys(to_jsonb(new)) k
 where k in ('name','nickname','birth_date','job_title','profile_notes','hired_at','account_status') and (to_jsonb(new)->k) is distinct from (to_jsonb(old)->k);
 if v_changed is null then return new; end if;
 select name into v_name from public.profiles where id=auth.uid() and organization_id=new.organization_id;
 if not found then raise exception '無權修改個人資料' using errcode='42501'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(new.organization_id,'permission.update',auth.uid(),v_name,'profile',new.id::text,
 jsonb_build_object('account_status',old.account_status)::text,
 jsonb_build_object('changed_fields',v_changed,'account_status',new.account_status)::text,'ok');
 return new;
end $profile$;
revoke all on function public.guard_audit_profile_update() from public,anon,authenticated,service_role;
create trigger trg_guard_audit_profile_update after update on public.profiles for each row execute function public.guard_audit_profile_update();

create or replace function public.create_assigned_todo_atomic(p_assignee uuid,p_title text,p_detail text default '',p_href text default '/todos')
returns uuid language plpgsql security definer set search_path=public,pg_temp as $todo$
declare v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid(); v_name text; v_id uuid;
begin
 select name into v_name from public.profiles where id=v_actor and organization_id=v_org and coalesce(account_status,'active')='active';
 if not found then raise exception '帳號未啟用或未登入' using errcode='42501'; end if;
 if nullif(btrim(p_title),'') is null then raise exception '請填寫待辦標題'; end if;
 perform 1 from public.profiles where id=p_assignee and organization_id=v_org and coalesce(account_status,'active')='active' for share;
 if not found then raise exception '指派對象不存在、停用或不屬於目前組織' using errcode='42501'; end if;
 insert into public.notices(organization_id,user_id,kind,title,detail,status,unread,href)
 values(v_org,p_assignee,'todo',btrim(p_title),coalesce(nullif(btrim(p_detail),''),'由 '||v_name||' 指派'),'open',true,coalesce(p_href,'/todos')) returning id into v_id;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,after_json,result)
 values(v_org,'todo.assign',v_actor,v_name,'todo',v_id::text,jsonb_build_object('assigneeUserId',p_assignee)::text,'ok');
 return v_id;
end $todo$;
revoke all on function public.create_assigned_todo_atomic(uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.create_assigned_todo_atomic(uuid,text,text,text) to authenticated;

-- Server-side time check and compare-and-set: a stale expiration cannot erase
-- a newer draft state or a successfully submitted cash result.
create or replace function public.expire_line_draft_atomic(p_id uuid,p_org uuid,p_profile uuid,p_last_activity timestamptz)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $expire$
declare v_count integer;
begin
 update public.line_flow_drafts set flow_status='expired',current_step=null,draft_payload='{}'::jsonb,paused_at=null,expires_at=null,last_activity_at=now(),updated_at=now()
 where id=p_id and organization_id=p_org and profile_id=p_profile and last_activity_at=p_last_activity
 and last_activity_at<clock_timestamp()-interval '24 hours'
 and flow_status in ('collecting','awaiting_confirmation','processing','paused') and cash_submission_result is null;
 get diagnostics v_count=row_count;
 return v_count=1;
end $expire$;
revoke all on function public.expire_line_draft_atomic(uuid,uuid,uuid,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.expire_line_draft_atomic(uuid,uuid,uuid,timestamptz) to service_role;
notify pgrst,'reload schema';
