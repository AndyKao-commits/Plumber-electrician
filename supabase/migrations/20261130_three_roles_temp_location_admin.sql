update public.org_role_groups
set name = '主管'
where template = 'admin'
  and name = '管理員';

update public.org_role_groups
set name = '管理員'
where template = 'owner'
  and name in ('老闆／管理者','老闆','管理者');

create or replace function public.manage_temporary_location(
  p_temporary_location_id uuid,
  p_name text default null,
  p_is_active boolean default null
)
returns table (
  id uuid,
  name text,
  is_active boolean,
  merged_into_site_id uuid
)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_org uuid := public.current_user_org_id();
  v_name text;
  v_norm text;
begin
  if auth.uid() is null then raise exception '尚未登入'; end if;
  if not public.current_user_is_boss_like() then
    raise exception '僅管理員可管理暫存地點';
  end if;

  select t.name into v_name
  from public.temporary_locations t
  where t.id = p_temporary_location_id
    and t.organization_id = v_org
  for update;

  if not found then raise exception '找不到暫存地點'; end if;

  if p_name is not null then
    v_name := trim(p_name);
    if v_name = '' then raise exception '地點名稱不可空白'; end if;
    v_norm := public.normalize_temporary_location_name(v_name);
  end if;

  update public.temporary_locations t
  set name = case when p_name is null then t.name else v_name end,
      normalized_name = case when p_name is null then t.normalized_name else v_norm end,
      is_active = coalesce(p_is_active, t.is_active),
      updated_at = now()
  where t.id = p_temporary_location_id
    and t.organization_id = v_org;

  return query
  select t.id, t.name, t.is_active, t.merged_into_site_id
  from public.temporary_locations t
  where t.id = p_temporary_location_id
    and t.organization_id = v_org;
end;
$$;

revoke all on function public.manage_temporary_location(uuid,text,boolean)
from public, anon;
grant execute on function public.manage_temporary_location(uuid,text,boolean)
to authenticated;
