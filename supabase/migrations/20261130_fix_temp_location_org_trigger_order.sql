create or replace function public.sync_finance_temporary_location()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_temp public.temporary_locations%rowtype;
  v_site_name text;
  v_org uuid := coalesce(new.organization_id, public.current_user_org_id());
begin
  if new.site_id is not null then
    new.temporary_location_id := null;
    return new;
  end if;

  if new.temporary_location_id is null then
    new.site_name := null;
    return new;
  end if;

  if v_org is null then
    raise exception '找不到所屬組織';
  end if;

  select *
    into v_temp
  from public.temporary_locations
  where id = new.temporary_location_id
    and organization_id = v_org;

  if not found then
    raise exception '暫存地點不屬於目前組織';
  end if;

  if v_temp.merged_into_site_id is not null then
    select s.name into v_site_name
    from public.sites s
    where s.id = v_temp.merged_into_site_id
      and s.organization_id = v_org;

    if v_site_name is not null then
      new.site_id := v_temp.merged_into_site_id;
      new.site_name := v_site_name;
      new.temporary_location_id := null;
      return new;
    end if;
  end if;

  if not v_temp.is_active then
    raise exception '此暫存地點已停用';
  end if;

  new.site_name := v_temp.name;
  return new;
end;
$$;
