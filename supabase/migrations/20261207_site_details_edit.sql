-- Protect existing site identity fields without changing creation or status workflows.
create or replace function public.guard_site_details_edit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and (
    new.name is distinct from old.name or
    new.customer_name is distinct from old.customer_name or
    new.address is distinct from old.address
  ) then
    if coalesce(public.current_user_role(), '') not in ('boss', 'owner')
       or old.organization_id is distinct from public.current_user_org_id() then
      raise exception '僅管理員可編輯工地資料' using errcode = '42501';
    end if;
    if nullif(btrim(new.name), '') is null then
      raise exception '請輸入工地名稱' using errcode = '22023';
    end if;
    insert into public.audit_logs (organization_id, action, actor_id, actor_name, target_type, target_id, before_json, after_json, result)
    select old.organization_id, 'site.update', p.id, coalesce(p.name, ''), 'site', old.id::text,
      jsonb_build_object('name', old.name, 'customerName', old.customer_name, 'address', old.address)::text,
      jsonb_build_object('name', new.name, 'customerName', new.customer_name, 'address', new.address)::text,
      'ok'
    from public.profiles p where p.id = auth.uid();
  end if;
  return new;
end;
$$;
drop trigger if exists trg_guard_site_details_edit on public.sites;
create trigger trg_guard_site_details_edit
before update of name, customer_name, address on public.sites
for each row execute function public.guard_site_details_edit();
