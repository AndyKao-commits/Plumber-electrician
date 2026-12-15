-- Team identity: only the current team owner may rename their own organization.
-- No cross-team input is accepted; the organization is derived from auth.uid().
create or replace function public.rename_current_organization(p_name text)
returns public.organizations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_user_org_id();
  v_actor public.profiles%rowtype;
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\\s+', ' ', 'g');
  v_old_name text;
  v_org public.organizations%rowtype;
begin
  if auth.uid() is null or v_org_id is null then
    raise exception '尚未登入' using errcode = '42501';
  end if;
  if not public.current_user_is_boss_like() then
    raise exception '僅團隊老闆可修改團隊名稱' using errcode = '42501';
  end if;
  if char_length(v_name) not between 2 and 50 then
    raise exception '團隊名稱請填寫 2～50 個字' using errcode = '22023';
  end if;

  select * into v_actor
  from public.profiles
  where id = auth.uid() and organization_id = v_org_id and account_status = 'active';
  if not found then
    raise exception '找不到有效的團隊老闆帳號' using errcode = '42501';
  end if;

  select name into v_old_name
  from public.organizations
  where id = v_org_id
  for update;
  if not found then
    raise exception '找不到團隊' using errcode = 'P0002';
  end if;

  update public.organizations
  set name = v_name
  where id = v_org_id
  returning * into v_org;
  if not found then
    raise exception '找不到團隊' using errcode = 'P0002';
  end if;

  insert into public.audit_logs (
    organization_id, action, actor_id, actor_name,
    target_type, target_id, before_json, after_json, result, message
  ) values (
    v_org_id,
    'organization.rename',
    v_actor.id,
    v_actor.name,
    'organization',
    v_org_id::text,
    jsonb_build_object('name', v_old_name)::text,
    jsonb_build_object('name', v_name)::text,
    'ok',
    '更新團隊名稱'
  );

  return v_org;
end;
$$;

revoke all on function public.rename_current_organization(text) from public, anon;
grant execute on function public.rename_current_organization(text) to authenticated;
