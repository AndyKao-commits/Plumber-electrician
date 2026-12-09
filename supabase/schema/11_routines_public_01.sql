-- Current production routine definitions; schema reference only.
-- NOT a migration; not safe to execute directly. Ownership and ACL are recorded separately.
-- Captured 2026-12-09. No business rows or credentials exported.

-- public.admin_purge_member_profile(p_target_id uuid, p_confirm_name text)
-- Source MD5: f208b43b5c6e78bb1da161eaa18ab878
CREATE OR REPLACE FUNCTION public.admin_purge_member_profile(p_target_id uuid, p_confirm_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
  v_confirm text := trim(coalesce(p_confirm_name, ''));
  v_features jsonb;
  v_overrides jsonb;
  v_allowed boolean := false;
  v_mode text;
  v_deleted_name text;
  v_forced_out int := 0;
  v_sites_cleared int := 0;
begin
  if v_uid is null then
    raise exception '尚未登入';
  end if;
  if p_target_id is null then
    raise exception '缺少目標帳號';
  end if;
  if v_confirm = '' then
    raise exception '請填寫被刪除者姓名以確認';
  end if;

  select * into v_actor from public.profiles where id = v_uid;
  if not found then
    raise exception '找不到管理者資料';
  end if;

  if not public.current_user_is_boss_like() or v_actor.organization_id is null then
    raise exception '無權使用帳號管理';
  end if;

  select * into v_target from public.profiles where id = p_target_id;
  if not found then
    raise exception '找不到要刪除的帳號';
  end if;
  if v_target.organization_id is distinct from v_actor.organization_id then
    raise exception '不可刪除其他公司的帳號';
  end if;
  if v_target.id = v_actor.id then
    raise exception '不可刪除自己的帳號';
  end if;
  if v_target.role::text in ('boss', 'owner') then
    raise exception '不可刪除老闆帳號';
  end if;
  if v_confirm is distinct from trim(v_target.name) then
    raise exception '姓名不符，請輸入被刪除者正確姓名';
  end if;

  -- Force clock-out any open shift so they never stay 「上班中」.
  update public.attendance
    set
      status = 'clocked_out',
      clock_out_at = coalesce(clock_out_at, now()),
      note = trim(coalesce(note, '') || ' [刪除帳號強制下班]')
    where user_id = v_target.id
      and status = 'clocked_in';
  get diagnostics v_forced_out = row_count;

  -- Remove live site memberships (history tables keep FKs separately).
  delete from public.site_members where user_id = v_target.id;
  get diagnostics v_sites_cleared = row_count;

  perform set_config('app.allow_privileged_profile_update', 'on', true);

  begin
    delete from public.profiles where id = v_target.id;
    v_mode := 'hard';
  exception when foreign_key_violation then
    v_deleted_name := trim(v_target.name);
    if v_deleted_name not like '%（已刪除）' then
      v_deleted_name := v_deleted_name || '（已刪除）';
    end if;
    update public.profiles
      set
        name = v_deleted_name,
        account_status = 'disabled',
        login_id = null,
        line_user_id = null,
        phone = null,
        email = null,
        must_change_password = false,
        finance_authorized = false,
        access_template = 'member',
        role_group_id = null,
        role_group_name = null,
        features = '{}'::jsonb,
        permission_overrides = '{}'::jsonb,
        profile_notes = coalesce(profile_notes || E'\n', '') ||
          ('[已刪除帳號 ' || to_char(now() at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI') || ']')
    where id = v_target.id;
    v_mode := 'soft';
  end;

  insert into public.audit_logs (
    organization_id, action, actor_id, actor_name,
    target_type, target_id, before_json, after_json, result, message
  ) values (
    v_actor.organization_id,
    'account.delete',
    v_actor.id,
    v_actor.name,
    'profile',
    v_target.id::text,
    jsonb_build_object(
      'id', v_target.id,
      'name', v_target.name,
      'login_id', v_target.login_id,
      'phone', v_target.phone,
      'role', v_target.role::text
    )::text,
    jsonb_build_object(
      'mode', v_mode,
      'forced_clock_out', v_forced_out,
      'site_members_cleared', v_sites_cleared
    )::text,
    'ok',
    case when v_mode = 'hard'
      then '已刪除帳號 ' || v_target.name
      else '已停用並清除登入資料（仍有歷史紀錄關聯）：' || v_target.name
    end
  );

  return jsonb_build_object(
    'ok', true,
    'mode', v_mode,
    'id', v_target.id,
    'name', v_target.name,
    'forced_clock_out', v_forced_out,
    'site_members_cleared', v_sites_cleared
  );
end;
$function$;

-- public.approve_attendance_correction_atomic(p_correction_id uuid)
-- Source MD5: 0e3977241e95420430fddc63bb9e5cee
CREATE OR REPLACE FUNCTION public.approve_attendance_correction_atomic(p_correction_id uuid)
 RETURNS attendance_corrections
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
end $function$;

-- public.assert_billing_parent_accepted()
-- Source MD5: a5203c783ea4ca5af5c6c37e03154371
CREATE OR REPLACE FUNCTION public.assert_billing_parent_accepted()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  ws text;
begin
  select workflow_status into ws from public.quotations where id = new.quotation_id;
  if ws is distinct from 'accepted' then
    raise exception 'billing requires an accepted quotation';
  end if;
  return new;
end;
$function$;

-- public.assert_change_order_parent_accepted()
-- Source MD5: cced1c020a9b08f69adfd7334c94280e
CREATE OR REPLACE FUNCTION public.assert_change_order_parent_accepted()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  ws text;
begin
  if tg_op = 'INSERT' then
    select workflow_status into ws
    from public.quotations
    where id = new.quotation_id;
    if ws is distinct from 'accepted' then
      raise exception 'change orders require an accepted quotation';
    end if;
  end if;
  return new;
end;
$function$;

-- public.assert_empty_site_before_delete()
-- Source MD5: d0d33fbe05a6e98481ece3b338298885
CREATE OR REPLACE FUNCTION public.assert_empty_site_before_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r record; v_has boolean;
begin
 -- All actual foreign-key relationships except the membership mapping.
 for r in
  select ns.nspname as schema_name, c.relname as table_name, a.attname as column_name
  from pg_constraint k join pg_class c on c.oid=k.conrelid
  join pg_namespace ns on ns.oid=c.relnamespace
  join pg_attribute a on a.attrelid=c.oid and a.attnum=k.conkey[1]
  where k.contype='f' and k.confrelid='public.sites'::regclass
    and ns.nspname='public' and cardinality(k.conkey)=1 and c.relname <> 'site_members'
 loop
  execute format('select exists(select 1 from %I.%I where %I=$1)',r.schema_name,r.table_name,r.column_name) into v_has using old.id;
  if v_has then raise exception '案件仍有關聯歷史資料，請改用結案封存'; end if;
 end loop;
 return old;
end; $function$;

-- public.assign_attendance_site_atomic(p_site_id uuid)
-- Source MD5: 7c2d0430dd5cc838419ac72c86a24b6e
CREATE OR REPLACE FUNCTION public.assign_attendance_site_atomic(p_site_id uuid)
 RETURNS attendance
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 if auth.uid() is null or public.current_user_org_id() is null then raise exception '尚未登入' using errcode='42501'; end if;
 return private.assign_attendance_site_internal(auth.uid(),public.current_user_org_id(),p_site_id,null);
end $function$;

-- public.assign_attendance_site_line_atomic(p_user_id uuid, p_org_id uuid, p_site_id uuid, p_expected_attendance_id uuid)
-- Source MD5: 1636c3ca6ef6391a5e9b9431072bb6c6
CREATE OR REPLACE FUNCTION public.assign_attendance_site_line_atomic(p_user_id uuid, p_org_id uuid, p_site_id uuid, p_expected_attendance_id uuid)
 RETURNS attendance
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 if p_expected_attendance_id is null then raise exception '缺少原始出勤班次'; end if;
 return private.assign_attendance_site_internal(p_user_id,p_org_id,p_site_id,p_expected_attendance_id);
end $function$;

-- public.attendance_day_end(p_clock_in_at timestamp with time zone)
-- Source MD5: f65e88892aaea7358b76b21b7c61090a
CREATE OR REPLACE FUNCTION public.attendance_day_end(p_clock_in_at timestamp with time zone)
 RETURNS timestamp with time zone
 LANGUAGE sql
 IMMUTABLE STRICT
 SET search_path TO 'public'
AS $function$
  select (
    (
      (p_clock_in_at at time zone 'Asia/Taipei')::date
      + interval '1 day'
      - interval '1 second'
    ) at time zone 'Asia/Taipei'
  )
$function$;

-- public.audit_authenticated_field_finance()
-- Source MD5: 5cde6faef2fbd8edcb84ffbac8c2f301
CREATE OR REPLACE FUNCTION public.audit_authenticated_field_finance()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 v_before jsonb; v_after jsonb; v_row jsonb;
 v_org uuid; v_actor uuid:=auth.uid(); v_name text;
 v_action text; v_target text; v_status text; v_id text;
begin
 if current_user <> 'authenticated' then
  if tg_op='DELETE' then return old; else return new; end if;
 end if;
 if tg_op<>'INSERT' then v_before:=to_jsonb(old); end if;
 if tg_op<>'DELETE' then v_after:=to_jsonb(new); end if;
 if tg_op='UPDATE' and v_before=v_after then return new; end if;
 v_row:=coalesce(v_after,v_before);
 v_org:=(v_row->>'organization_id')::uuid;
 v_id:=v_row->>'id';
 v_status:=v_row->>'status';
 if v_actor is null or v_org is distinct from public.current_user_org_id() then
  raise exception '無權建立帳務操作紀錄' using errcode='42501';
 end if;
 select name into v_name from public.profiles where id=v_actor and organization_id=v_org;
 if not found then raise exception '找不到操作人員'; end if;
 case tg_table_name
 when 'expense_reports' then
  v_target:='expense_report';
  v_action:=case when tg_op='INSERT' then 'expense.create' when tg_op='DELETE' then 'expense.cancel'
   when v_before->>'status' is distinct from v_status then case v_status when 'confirmed' then 'expense.confirm' when 'returned' then 'expense.return' when 'cancelled' then 'expense.cancel' else 'expense.update' end
   else 'expense.update' end;
 when 'cash_receipt_reports' then
  v_target:='cash_receipt';
  v_action:=case when tg_op='INSERT' then 'receipt.create' when tg_op='DELETE' then 'receipt.cancel'
   when v_before->>'quotation_id' is distinct from v_after->>'quotation_id' then 'receipt.link_quote' else 'receipt.update' end;
 when 'employee_advances' then
  v_target:='employee_advance';
  v_action:=case when tg_op='INSERT' then 'advance.create' when tg_op='DELETE' then 'advance.cancel'
   when v_before->>'status' is distinct from v_status then case v_status when 'settled' then 'advance.settle' when 'cancelled' then 'advance.cancel' else 'advance.update' end
   else 'advance.update' end;
 else raise exception '不支援此帳務操作紀錄';
 end case;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result,message)
 values(v_org,v_action,v_actor,v_name,v_target,v_id,v_before::text,
 case when tg_op='DELETE' then '{"purged":true}' else v_after::text end,'ok',
 case when tg_op='DELETE' then '永久刪除已作廢紀錄' else null end);
 if tg_op='DELETE' then return old; else return new; end if;
end $function$;

-- public.audit_authenticated_salary_write()
-- Source MD5: 9df836fa3fffd64fd6d32222d9d00631
CREATE OR REPLACE FUNCTION public.audit_authenticated_salary_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_before jsonb; v_after jsonb; v_row jsonb; v_org uuid; v_action text; v_target text; v_name text;
begin
 if current_user<>'authenticated' then if tg_op='DELETE' then return old; else return new; end if; end if;
 if tg_op<>'INSERT' then v_before:=to_jsonb(old); end if;
 if tg_op<>'DELETE' then v_after:=to_jsonb(new); end if;
 if tg_op='UPDATE' and v_before=v_after then return new; end if;
 v_row:=coalesce(v_after,v_before); v_org:=(v_row->>'organization_id')::uuid;
 if auth.uid() is null or v_org is distinct from public.current_user_org_id() or not coalesce(public.current_user_is_boss_like(),false) then raise exception '無權操作薪資' using errcode='42501'; end if;
 if tg_table_name='salary_entries' then
  v_target:='salary_entry';
  v_action:=case when tg_op='INSERT' then 'salary.entry.create' when tg_op='DELETE' then 'salary.entry.delete'
   when v_before->>'status' is distinct from v_after->>'status' then 'salary.entry.'||(v_after->>'status') else 'salary.entry.update' end;
 else
  v_target:='salary_payment'; v_action:='salary.payment.'||case tg_op when 'INSERT' then 'create' when 'DELETE' then 'delete' else 'update' end;
 end if;
 select name into v_name from public.profiles where id=auth.uid() and organization_id=v_org;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(v_org,v_action,auth.uid(),v_name,v_target,v_row->>'id',v_before::text,v_after::text,'ok');
 if tg_op='DELETE' then return old; else return new; end if;
end $function$;

-- public.audit_own_todo_completion()
-- Source MD5: 9d91997d70e97d0a6ba2057680f4356e
CREATE OR REPLACE FUNCTION public.audit_own_todo_completion()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_name text;
begin
 if current_user<>'authenticated' or old.kind<>'todo' or old.status='done' or new.status<>'done' then return new; end if;
 if auth.uid() is null or old.user_id is distinct from auth.uid() or old.organization_id is distinct from public.current_user_org_id() then raise exception '無權完成待辦' using errcode='42501'; end if;
 select name into v_name from public.profiles where id=auth.uid() and organization_id=old.organization_id;
 if not found then raise exception '無權完成待辦' using errcode='42501'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(old.organization_id,'todo.complete',auth.uid(),v_name,'todo',old.id::text,jsonb_build_object('status',old.status)::text,jsonb_build_object('status','done')::text,'ok');
 return new;
end $function$;

-- public.audit_spend_setting_write()
-- Source MD5: b28f07c6843f8507f9a2a48eeec9badf
CREATE OR REPLACE FUNCTION public.audit_spend_setting_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_name text;
begin
 if current_user<>'authenticated' then return new; end if;
 if auth.uid() is null or new.organization_id is distinct from public.current_user_org_id() or not coalesce(public.current_user_is_boss_like(),false) then raise exception '無權修改額度' using errcode='42501'; end if;
 select name into v_name from public.profiles where id=auth.uid() and organization_id=new.organization_id;
 if not found or new.updated_by is distinct from auth.uid() then raise exception '額度操作人員不符' using errcode='42501'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(new.organization_id,'permission.update',auth.uid(),v_name,'org_spend_settings',new.organization_id::text,case when tg_op='UPDATE' then to_jsonb(old)::text else null end,to_jsonb(new)::text,'ok');
 return new;
end $function$;

-- public.authorize_quotation_version_soft_delete()
-- Source MD5: 857d7105443ecc5d75ff5e9460a4ffe3
CREATE OR REPLACE FUNCTION public.authorize_quotation_version_soft_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if (
    new.deleted_at is distinct from old.deleted_at
    or new.deleted_by is distinct from old.deleted_by
    or new.delete_reason is distinct from old.delete_reason
  ) then
    if public.current_user_role() not in ('boss', 'owner', 'admin') then
      raise exception '無權刪除報價版本';
    end if;
    if new.deleted_at is not null and new.deleted_by is distinct from auth.uid() then
      raise exception '報價版本刪除者必須是目前使用者';
    end if;
  end if;
  return new;
end;
$function$;

-- public.auto_close_my_expired_attendance()
-- Source MD5: 4eef584d5ec8cadf5e804280d39caadd
CREATE OR REPLACE FUNCTION public.auto_close_my_expired_attendance()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_closed integer := 0;
begin
  if (select auth.uid()) is null then
    raise exception 'authentication required';
  end if;

  update public.attendance
  set status = 'clocked_out',
      clock_out_at = public.attendance_day_end(clock_in_at),
      note = trim(coalesce(note, '') || ' [跨日自動下班]')
  where status = 'clocked_in'
    and (clock_in_at at time zone 'Asia/Taipei')::date
        < (now() at time zone 'Asia/Taipei')::date
    and user_id = (select auth.uid());

  get diagnostics v_closed = row_count;
  return v_closed;
end;
$function$;

-- public.boss_set_member_access(p_target_user_id uuid, p_role_group_name text, p_access_template text, p_finance_authorized boolean, p_role_group_id uuid, p_features jsonb, p_permission_overrides jsonb)
-- Source MD5: c594ebed472f35fb0447441a90ef6c9a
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

-- public.cancel_employee_advance_atomic(p_id uuid, p_note text)
-- Source MD5: a7cee399eb172bac56de5db43fed1884
CREATE OR REPLACE FUNCTION public.cancel_employee_advance_atomic(p_id uuid, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
 v_actor uuid := auth.uid();
 v_org uuid := public.current_user_org_id();
 a public.employee_advances%rowtype;
 e public.expense_reports%rowtype;
 v_note text := nullif(btrim(p_note),'');
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可取消代墊'; end if;
 select * into a from public.employee_advances where id=p_id and organization_id=v_org for update;
 if not found then raise exception '找不到代墊'; end if;
 if a.status not in ('open','settled') then raise exception '代墊狀態不允許取消'; end if;
 if a.status='settled' then
  if a.expense_report_id is null then raise exception '缺少核銷支出關聯，請先確認帳務'; end if;
  select * into e from public.expense_reports where id=a.expense_report_id and organization_id=v_org for update;
  if not found then raise exception '找不到核銷支出，請先確認帳務'; end if;
  if exists(select 1 from public.employee_advances x where x.organization_id=v_org and x.expense_report_id=e.id and x.id<>a.id and x.status='settled') then raise exception '此為舊版合併核銷，不可單獨取消'; end if;
  if e.status not in ('confirmed','cancelled') then raise exception '核銷支出狀態異常'; end if;
 update public.employee_advances set status='cancelled',note=coalesce(v_note,a.note,'管理員取消代墊') where id=a.id and organization_id=v_org;
 if not found then raise exception '無法取消代墊'; end if;
  if e.status='confirmed' then
   update public.expense_reports set status='cancelled',reviewed_by=v_actor,reviewed_at=now(),review_note=coalesce(v_note,'取消代墊核銷連帶取消支出') where id=e.id and organization_id=v_org;
   if not found then raise exception '無法取消核銷支出'; end if;
  end if;
 else
 update public.employee_advances set status='cancelled',note=coalesce(v_note,a.note,'管理員取消代墊') where id=a.id and organization_id=v_org;
 if not found then raise exception '無法取消代墊'; end if;
 end if;
 return a.id;
end; $function$;

-- public.claim_line_event_lease(p_user_id text, p_token uuid)
-- Source MD5: 9ff0dff2b91307d5ed792140d4ef1564
CREATE OR REPLACE FUNCTION public.claim_line_event_lease(p_user_id text, p_token uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare acquired boolean;
begin
  insert into public.line_event_leases as l (line_user_id, token, expires_at)
    values (p_user_id, p_token, clock_timestamp() + interval '10 minutes')
    on conflict (line_user_id) do update set token = excluded.token, expires_at = excluded.expires_at
    where l.expires_at < clock_timestamp()
    returning true into acquired;
  return coalesce(acquired, false);
end;
$function$;

-- public.complete_line_todo_atomic(p_id uuid, p_org uuid, p_profile uuid, p_line_user_id text)
-- Source MD5: 0831055d3b8e6f64b0446ff4968be293
CREATE OR REPLACE FUNCTION public.complete_line_todo_atomic(p_id uuid, p_org uuid, p_profile uuid, p_line_user_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_name text; v_row public.notices%rowtype;
begin
 select name into v_name from public.profiles where id=p_profile and organization_id=p_org and line_user_id=p_line_user_id and nullif(p_line_user_id,'') is not null and coalesce(account_status,'active')='active';
 if not found then raise exception 'LINE 身分驗證失敗' using errcode='42501'; end if;
 select * into v_row from public.notices where id=p_id and organization_id=p_org and user_id=p_profile and kind='todo' for update;
 if not found then raise exception '找不到待辦或無權操作' using errcode='42501'; end if;
 if v_row.status<>'done' then
  update public.notices set status='done',unread=false where id=p_id;
  insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
  values(p_org,'todo.complete',p_profile,v_name,'todo',p_id::text,jsonb_build_object('status',v_row.status)::text,jsonb_build_object('status','done','source','line')::text,'ok');
 end if;
 return jsonb_build_object('id',v_row.id,'title',v_row.title);
end $function$;

-- public.complete_signup(p_name text, p_org_name text, p_login_id text)
-- Source MD5: 32dd06e40089b9058fcd825e470c0798
CREATE OR REPLACE FUNCTION public.complete_signup(p_name text, p_org_name text DEFAULT NULL::text, p_login_id text DEFAULT NULL::text)
 RETURNS profiles
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 raise exception '本系統不開放自行註冊，請由管理員開通帳號' using errcode='42501';
end $function$;

-- public.confirm_construction_photo_delete(p_ids uuid[])
-- Source MD5: bbacb98a4b36abe86d0bac40076a0308
CREATE OR REPLACE FUNCTION public.confirm_construction_photo_delete(p_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_count integer;
begin
 perform private.check_construction_photo_delete(p_ids);
 if exists(select 1 from public.photo_uploads p where p.id=any(p_ids)
 and (p.deletion_requested_at is null or p.deletion_requested_by is distinct from auth.uid()
 or exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=p.storage_path)))
 then raise exception '照片檔案尚未確認刪除，請重新整理後人工確認'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select p.organization_id,'photo.delete',auth.uid(),a.name,'photo_upload',p.id::text,
 jsonb_build_object('storagePath',p.storage_path,'siteId',p.site_id,'uploadedBy',p.uploaded_by)::text,'ok'
 from public.photo_uploads p join public.profiles a on a.id=auth.uid() where p.id=any(p_ids);
 delete from public.photo_uploads where id=any(p_ids);
 get diagnostics v_count=row_count;
 if v_count<>cardinality(p_ids) then raise exception '照片紀錄刪除未完成'; end if;
 return v_count;
end $function$;

-- public.confirm_line_draft_media_delete(p_org uuid, p_user uuid, p_batch uuid, p_ids uuid[])
-- Source MD5: 2c0b028c38b148a1b18e24b9ddd1ea63
CREATE OR REPLACE FUNCTION public.confirm_line_draft_media_delete(p_org uuid, p_user uuid, p_batch uuid, p_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_count integer;
begin
 if p_ids is null or cardinality(p_ids)=0 or array_position(p_ids,null) is not null or cardinality(p_ids)<>(select count(distinct x) from unnest(p_ids) x) then raise exception '草稿照片識別無效'; end if;
 perform 1 from public.photo_uploads p where id=any(p_ids) and organization_id=p_org and uploaded_by=p_user and batch_id=p_batch and status='pending' and source='line' order by id for update;
 get diagnostics v_count=row_count;
 if v_count<>cardinality(p_ids) or exists(select 1 from public.photo_uploads p where id=any(p_ids) and (
 p.deletion_requested_at is null or p.deletion_requested_by is distinct from p_user
 or public.photo_path_is_finance(p.storage_path)
 or exists(select 1 from public.construction_reports r where r.photo_upload_id=p.id)
 or exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=p.storage_path)
 )) then raise exception '草稿照片刪除未確認'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select p.organization_id,'photo.draft_delete',p_user,a.name,'photo_upload',p.id::text,jsonb_build_object('storagePath',p.storage_path,'batchId',p.batch_id)::text,'ok'
 from public.photo_uploads p join public.profiles a on a.id=p_user where p.id=any(p_ids);
 delete from public.photo_uploads where id=any(p_ids);
 get diagnostics v_count=row_count;
 if v_count<>cardinality(p_ids) then raise exception '草稿照片刪除未完成'; end if;
 return v_count;
end $function$;

-- public.confirm_salary_statement(p_employee uuid, p_year integer, p_month integer)
-- Source MD5: 9da236bf94c652a7f4716ad9f321721c
CREATE OR REPLACE FUNCTION public.confirm_salary_statement(p_employee uuid, p_year integer, p_month integer)
 RETURNS salary_statements
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare org uuid; employee_name text; v int; result public.salary_statements; snapshot jsonb; payment_snapshot jsonb;
begin
 if auth.uid() is null or not public.current_user_is_boss_like() then raise exception '僅管理員可確認薪資單'; end if;
 org:=public.current_user_org_id();
 if p_year is null or p_year not between 2000 and 2100 or p_month is null or p_month not between 1 and 12 then raise exception '薪資月份無效'; end if;
 select name into employee_name from public.profiles where id=p_employee and organization_id=org;
 if not found then raise exception '找不到組織成員'; end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||':'||p_employee::text||':'||p_year::text||':'||p_month::text,0));
 -- One statement snapshot: unresolved items cannot be silently omitted.
 select jsonb_agg(jsonb_build_object('id',e.id,'entryDate',e.entry_date,'category',e.category,'title',e.title,'amount',e.amount,'status',e.status,'note',e.note,'source',e.source,'attendanceDate',e.attendance_date,'dayFraction',e.day_fraction) order by e.entry_date,e.id)
 into snapshot from public.salary_entries e where e.organization_id=org and e.user_id=p_employee and e.period_year=p_year and e.period_month=p_month and e.status<>'cancelled';
 if snapshot is null then raise exception '尚無薪資明細'; end if;
 if exists(select 1 from jsonb_array_elements(snapshot) x where x->>'status' not in ('confirmed','paid')) then raise exception '仍有待確認薪資'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'paidOn',p.paid_on,'settlementYear',p.settlement_year,'settlementMonth',p.settlement_month,'amount',p.amount,'note',p.note) order by p.paid_on,p.id),'[]'::jsonb) into payment_snapshot from public.salary_payments p where p.organization_id=org and p.employee_id=p_employee and p.settlement_year=p_year and p.settlement_month=p_month;
 select * into result from public.salary_statements where organization_id=org and employee_id=p_employee and period_year=p_year and period_month=p_month order by version desc limit 1;
 if found and result.entries=snapshot and result.payments=payment_snapshot and result.employee_name=employee_name then return result; end if;
 v:=coalesce(result.version,0)+1;
 insert into public.salary_statements(organization_id,employee_id,period_year,period_month,version,employee_name,entries,payments,confirmed_by)
 values(org,p_employee,p_year,p_month,v,employee_name,snapshot,payment_snapshot,auth.uid()) returning * into result;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,after_json,result)
 values(org,'salary_statement.confirm',auth.uid(),(select name from public.profiles where id=auth.uid()),'salary_statement',result.id::text,jsonb_build_object('version',result.version)::text,'ok');
 return result;
end $function$;

-- public.confirm_site_purge_cleanup(p_site_id uuid)
-- Source MD5: 8a9d60c4efa56f875dd027c53eef14e9
CREATE OR REPLACE FUNCTION public.confirm_site_purge_cleanup(p_site_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_rows jsonb; v_count integer;
begin
 v_rows:=public.get_site_purge_cleanup(p_site_id);
 perform 1 from private.site_purge_media_cleanup c where c.site_id=p_site_id and c.organization_id=v_org order by c.storage_path for update;
 if exists(select 1 from private.site_purge_media_cleanup c where c.site_id=p_site_id and c.organization_id=v_org and c.confirmed_at is null
  and (exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=c.storage_path)
   or exists(select 1 from public.photo_uploads p where p.storage_path=c.storage_path)
   or exists(select 1 from public.expense_reports e where e.receipt_photo_path=c.storage_path)
   or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=c.storage_path)
   or exists(select 1 from public.employee_advances a where a.receipt_photo_path=c.storage_path)))
 then raise exception '附件尚未確認清除，請人工核對'; end if;
 update private.site_purge_media_cleanup set confirmed_at=now()
 where site_id=p_site_id and organization_id=v_org and confirmed_at is null;
 get diagnostics v_count=row_count;
 if v_count>0 then
  insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
  select v_org,'site.media_cleanup',auth.uid(),p.name,'site',p_site_id::text,jsonb_build_object('confirmed_count',v_count)::text,'ok'
  from public.profiles p where p.id=auth.uid() and p.organization_id=v_org;
 end if;
 return v_count;
end $function$;

-- public.construction_photo_remove_allowed(p_path text)
-- Source MD5: 8e6ec0d2dd67c5d325ff23a90bee7c35
CREATE OR REPLACE FUNCTION public.construction_photo_remove_allowed(p_path text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select not exists(select 1 from public.photo_uploads p where p.storage_path=p_path)
 or (not public.photo_path_is_finance(p_path)
 and exists(select 1 from public.photo_uploads p where p.storage_path=p_path
 and p.deletion_requested_at is not null and p.deletion_requested_by=auth.uid())
 and not exists(select 1 from public.photo_uploads p join public.construction_reports r on r.photo_upload_id=p.id where p.storage_path=p_path))
$function$;

-- public.consume_line_bind_code(p_code text, p_line_user_id text)
-- Source MD5: bd90423cb5b37628d673468cb3790ad8
CREATE OR REPLACE FUNCTION public.consume_line_bind_code(p_code text, p_line_user_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_code text := upper(trim(coalesce(p_code, '')));
  v_line text := trim(coalesce(p_line_user_id, ''));
  v_row public.line_bind_codes%rowtype;
  v_name text;
begin
  if v_code !~ '^[A-Z0-9]{6}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;
  if v_line = '' or length(v_line) < 10 then
    return jsonb_build_object('ok', false, 'error', 'invalid_line_user_id');
  end if;

  select * into v_row
  from public.line_bind_codes c
  where c.code = v_code
    and c.consumed_at is null
    and c.expires_at > now()
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'code_not_found_or_expired');
  end if;

  update public.profiles
  set line_user_id = null
  where line_user_id = v_line
    and id is distinct from v_row.profile_id;

  update public.profiles
  set line_user_id = v_line
  where id = v_row.profile_id
  returning name into v_name;

  update public.line_bind_codes
  set consumed_at = now()
  where id = v_row.id;

  return jsonb_build_object(
    'ok', true,
    'profile_id', v_row.profile_id,
    'name', coalesce(v_name, ''),
    'line_user_id', v_line
  );
end;
$function$;

-- public.correct_salary_entry_atomic(p_id uuid, p_amount numeric, p_title text, p_note text, p_note_provided boolean, p_reason text, p_expected_updated_at timestamp with time zone)
-- Source MD5: 506e8abbf88f9a10b63f77a1f5aa38ff
CREATE OR REPLACE FUNCTION public.correct_salary_entry_atomic(p_id uuid, p_amount numeric, p_title text, p_note text, p_note_provided boolean, p_reason text, p_expected_updated_at timestamp with time zone)
 RETURNS salary_entries
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid();
 v_before public.salary_entries%rowtype; v_after public.salary_entries%rowtype;
 v_reason text:=btrim(coalesce(p_reason,'')); v_name text;
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可更正薪資' using errcode='42501'; end if;
 if length(v_reason)<2 or length(v_reason)>200 then raise exception '更正原因無效'; end if;
 select * into v_before from public.salary_entries where id=p_id and organization_id=v_org for update;
 if not found then raise exception '找不到薪資項目' using errcode='42501'; end if;
 if v_before.status not in ('confirmed','paid') then raise exception '僅已確認／已支付項目需走更正流程'; end if;
 if p_expected_updated_at is null or v_before.updated_at is distinct from p_expected_updated_at then raise exception '薪資項目已變更，請重新整理'; end if;
 if p_amount is null or p_amount=0 or p_amount<>trunc(p_amount) then raise exception '薪資金額無效'; end if;
 if v_before.category='deduction' then p_amount:=-abs(p_amount); elsif v_before.category<>'adjustment' and p_amount<0 then raise exception '此類別金額需為正數'; end if;
 update public.salary_entries set amount=p_amount,title=coalesce(nullif(btrim(p_title),''),v_before.title),
 note=case when p_note_provided then nullif(btrim(p_note),'') else v_before.note end,updated_at=clock_timestamp()
 where id=p_id and organization_id=v_org returning * into v_after;
 if not found then raise exception '薪資更正失敗'; end if;
 insert into public.salary_entry_corrections(organization_id,salary_entry_id,before_json,after_json,reason,corrected_by)
 values(v_org,p_id,to_jsonb(v_before)::text,to_jsonb(v_after)::text,v_reason,v_actor);
 select name into v_name from public.profiles where id=v_actor and organization_id=v_org;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result,message)
 values(v_org,'salary.entry.correct',v_actor,v_name,'salary_entry',p_id::text,to_jsonb(v_before)::text,to_jsonb(v_after)::text,'ok',v_reason);
 return v_after;
end $function$;

-- public.create_assigned_todo_atomic(p_assignee uuid, p_title text, p_detail text, p_href text)
-- Source MD5: 9d55d67e1afd9ed96867f0f0ba4ab59c
CREATE OR REPLACE FUNCTION public.create_assigned_todo_atomic(p_assignee uuid, p_title text, p_detail text DEFAULT ''::text, p_href text DEFAULT '/todos'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
end $function$;

-- public.create_line_bind_code()
-- Source MD5: fc45a41d39a7210cebdf62617bd96f2a
CREATE OR REPLACE FUNCTION public.create_line_bind_code()
 RETURNS TABLE(code text, expires_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_org uuid := public.current_user_org_id();
  v_code text;
  v_expires timestamptz := now() + interval '10 minutes';
  v_attempt int := 0;
begin
  if v_uid is null or v_org is null then
    raise exception '尚未登入或無法決定組織';
  end if;

  update public.line_bind_codes
  set consumed_at = now()
  where profile_id = v_uid
    and consumed_at is null;

  loop
    v_attempt := v_attempt + 1;
    v_code := upper(substr(md5(random()::text || clock_timestamp()::text || v_uid::text || v_attempt::text), 1, 6));
    begin
      insert into public.line_bind_codes (organization_id, profile_id, code, expires_at)
      values (v_org, v_uid, v_code, v_expires);
      exit;
    exception when unique_violation then
      if v_attempt >= 8 then
        raise;
      end if;
    end;
  end loop;

  return query select v_code, v_expires;
end;
$function$;

-- public.create_notices_for_roles(p_roles text[], p_kind text, p_title text, p_detail text, p_href text, p_as_todo boolean, p_exclude_self boolean)
-- Source MD5: 772f2e5d5c3be0ec64775966f08a7e83
CREATE OR REPLACE FUNCTION public.create_notices_for_roles(p_roles text[], p_kind text, p_title text, p_detail text DEFAULT ''::text, p_href text DEFAULT NULL::text, p_as_todo boolean DEFAULT true, p_exclude_self boolean DEFAULT true)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org uuid := public.current_user_org_id();
  v_ids uuid[];
begin
  if v_org is null then
    raise exception '無法決定組織';
  end if;

  select coalesce(array_agg(p.id), array[]::uuid[])
    into v_ids
  from public.profiles p
  where p.organization_id = v_org
    and (
      p.role::text = any (p_roles)
      or (
        coalesce(p.access_template, '') = 'owner'
        and (
          'boss' = any (p_roles)
          or 'owner' = any (p_roles)
        )
      )
    )
    and (not p_exclude_self or p.id is distinct from auth.uid());

  return public.create_org_notices(
    v_ids,
    p_kind,
    p_title,
    p_detail,
    p_href,
    p_as_todo
  );
end;
$function$;

-- public.create_org_notices(p_recipient_ids uuid[], p_kind text, p_title text, p_detail text, p_href text, p_as_todo boolean)
-- Source MD5: 2c79636070505e0628527dba574d0301
CREATE OR REPLACE FUNCTION public.create_org_notices(p_recipient_ids uuid[], p_kind text, p_title text, p_detail text DEFAULT ''::text, p_href text DEFAULT NULL::text, p_as_todo boolean DEFAULT true)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org uuid := public.current_user_org_id();
  v_uid uuid;
  v_count integer := 0;
  v_kind text := case when p_as_todo then 'todo' else coalesce(nullif(p_kind, ''), 'notice') end;
begin
  if v_org is null then
    raise exception '無法決定組織';
  end if;
  if p_recipient_ids is null or array_length(p_recipient_ids, 1) is null then
    return 0;
  end if;
  if v_kind not in ('notice', 'todo') then
    v_kind := 'notice';
  end if;

  foreach v_uid in array p_recipient_ids loop
    if exists (
      select 1 from public.profiles p
      where p.id = v_uid and p.organization_id = v_org
    ) then
      insert into public.notices (
        organization_id, user_id, kind, title, detail, status, unread, href
      ) values (
        v_org, v_uid, v_kind, p_title, coalesce(p_detail, ''), 'open', true, p_href
      );
      v_count := v_count + 1;
    end if;
  end loop;

  return v_count;
end;
$function$;

-- public.current_user_feature_enabled(p_feature text)
-- Source MD5: 8c5a524de1bd0c9884aed14a49dcbd3f
CREATE OR REPLACE FUNCTION public.current_user_feature_enabled(p_feature text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select coalesce((select case
 when p_feature not in ('quotes','site_delete','photos') then false
 when p.role::text in ('boss','owner') or p.access_template='owner' then true
 when jsonb_typeof(p.permission_overrides->p_feature)='boolean' then (p.permission_overrides->>p_feature)::boolean
 when jsonb_typeof(p.features->p_feature)='boolean' then (p.features->>p_feature)::boolean
 when p_feature='quotes' then coalesce(p.access_template='admin',false)
 when p_feature='photos' then true else false end
 from public.profiles p where p.id=auth.uid() and coalesce(p.account_status,'active')='active'),false)
$function$;

-- public.current_user_is_boss_like()
-- Source MD5: 0e33792282890128dd5f646b8a125906
CREATE OR REPLACE FUNCTION public.current_user_is_boss_like()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select exists(select 1 from public.profiles where id=auth.uid() and coalesce(account_status,'active')='active' and (role::text in ('boss','owner') or access_template='owner'))
$function$;

-- public.current_user_org_id()
-- Source MD5: 70cfc6467adc637df329a3e14c971fb8
CREATE OR REPLACE FUNCTION public.current_user_org_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select organization_id from public.profiles where id=auth.uid() and coalesce(account_status,'active')='active'
$function$;

-- public.current_user_role()
-- Source MD5: 040b4591c79079275b9309079e5ec3e4
CREATE OR REPLACE FUNCTION public.current_user_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select case when role::text in ('boss','owner') or access_template='owner' then 'boss'
 when access_template='admin' then 'admin' when access_template='member' then 'member' else role::text end
 from public.profiles where id=auth.uid() and coalesce(account_status,'active')='active'
$function$;

-- public.delete_attendance_confirmed(p_id uuid, p_preview jsonb)
-- Source MD5: 0ace4020f38184e7ada36bbdd29abf44
CREATE OR REPLACE FUNCTION public.delete_attendance_confirmed(p_id uuid, p_preview jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid(); v_current jsonb; v_locations uuid[]; v_corrections uuid[];
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可刪除出勤' using errcode='42501'; end if;
 lock table public.attendance,public.attendance_corrections,public.location_checkins,public.salary_entries in share row exclusive mode nowait;
 perform 1 from public.attendance where id=p_id and organization_id=v_org for update;
 if not found then raise exception '找不到出勤紀錄' using errcode='42501'; end if;
 v_current:=public.get_attendance_delete_preview(p_id);
 if p_preview is distinct from v_current then raise exception '出勤關聯已變更，請重新確認'; end if;
 -- Only known children can be removed. Do not allow an unexpected FK cascade.
 if exists(select 1 from pg_constraint k
 join pg_class child on child.oid=k.conrelid join pg_namespace n on n.oid=child.relnamespace
 left join pg_attribute col on col.attrelid=k.conrelid and col.attnum=k.conkey[1]
 left join pg_attribute parentcol on parentcol.attrelid=k.confrelid and parentcol.attnum=k.confkey[1]
 where k.contype='f' and k.confrelid in ('public.attendance'::regclass,'public.attendance_corrections'::regclass,'public.location_checkins'::regclass)
 and not (k.confrelid='public.attendance'::regclass and n.nspname='public'
 and cardinality(k.conkey)=1 and cardinality(k.confkey)=1 and parentcol.attname='id' and col.attname='attendance_id'
 and child.relname in ('attendance_corrections','location_checkins')))
 then raise exception '存在未確認的出勤關聯，未執行刪除'; end if;
 select coalesce(array_agg(id),array[]::uuid[]) into v_locations from public.location_checkins where attendance_id=p_id;
 select coalesce(array_agg(id),array[]::uuid[]) into v_corrections from public.attendance_corrections where attendance_id=p_id;
 delete from public.location_checkins where organization_id=v_org and id=any(v_locations);
 delete from public.attendance_corrections where organization_id=v_org and id=any(v_corrections);
 delete from public.attendance where organization_id=v_org and id=p_id;
 if not found then raise exception '出勤刪除未確認'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select v_org,'attendance.delete',v_actor,name,'attendance',p_id::text,(v_current||jsonb_build_object('locationIds',v_locations,'correctionIds',v_corrections))::text,'ok'
 from public.profiles where id=v_actor and organization_id=v_org;
 if not found then raise exception '出勤刪除稽核失敗'; end if;
 return v_current;
end $function$;
