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

  select * into v_row from public.profiles where id = p_target_user_id;
  if not found then
    raise exception '找不到使用者';
  end if;
  if v_row.organization_id is distinct from v_actor_org then
    raise exception '不得跨組織設定';
  end if;
  if v_row.role::text in ('boss', 'owner') then
    raise exception '不可變更老闆帳號的身分組';
  end if;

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

  return v_row;
end;
$function$;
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
drop policy if exists case_operating_costs_org_all on public.case_operating_costs;
drop policy if exists case_operating_costs_finance_all on public.case_operating_costs;
create policy case_operating_costs_finance_all on public.case_operating_costs for all to authenticated
using (organization_id = public.current_user_org_id() and public.current_user_is_boss_like()
and exists (select 1 from public.quotations q where q.id = case_operating_costs.quotation_id and q.organization_id = public.current_user_org_id()))
with check (organization_id = public.current_user_org_id() and public.current_user_is_boss_like()
and exists (select 1 from public.quotations q where q.id = case_operating_costs.quotation_id and q.organization_id = public.current_user_org_id()));
revoke execute on function public.boss_set_member_access(uuid,text,text,boolean,uuid,jsonb,jsonb) from public, anon;
grant execute on function public.boss_set_member_access(uuid,text,text,boolean,uuid,jsonb,jsonb) to authenticated;
revoke execute on function public.admin_purge_member_profile(uuid,text) from public, anon;
grant execute on function public.admin_purge_member_profile(uuid,text) to authenticated;
