-- Atomic settlement: one expense per advance preserves independent cancellation.
create or replace function public.settle_employee_advances_atomic(p_ids uuid[], p_note text default null)
returns uuid[] language plpgsql security invoker set search_path=public as $$
declare
  v_org uuid := public.current_user_org_id();
  v_actor uuid := auth.uid();
  v_name text;
  a public.employee_advances%rowtype;
  v_expense uuid;
  v_ids uuid[] := '{}';
  v_count integer;
begin
  if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then
    raise exception '僅管理員可核銷代墊';
  end if;
  if coalesce(cardinality(p_ids),0)=0 or array_position(p_ids,null) is not null then raise exception '請至少選一筆有效代墊'; end if;
  select name into v_name from public.profiles where id=v_actor and organization_id=v_org;
  if v_name is null then raise exception '找不到管理員資料'; end if;
  -- Lock in deterministic order, validate the entire requested set before inserting.
  perform 1 from public.employee_advances where id=any(p_ids) and organization_id=v_org order by id for update;
  select count(*) into v_count from public.employee_advances where id=any(p_ids) and organization_id=v_org and status='open';
  if v_count <> cardinality(p_ids) then raise exception '代墊已核銷、重複選取或無權操作，請重新整理'; end if;
  for a in select * from public.employee_advances where id=any(p_ids) and organization_id=v_org order by id loop
    if a.site_id is not null and not exists(select 1 from public.sites s where s.id=a.site_id and s.organization_id=v_org) then raise exception '工地不屬於目前組織'; end if;
    insert into public.expense_reports(organization_id,site_id,site_name,temporary_location_id,location_text,item,amount,note,receipt_photo_path,status,reported_by,reported_by_name,reviewed_by,reviewed_at,review_note)
    values(v_org,a.site_id,a.site_name,a.temporary_location_id,a.location_text,'代墊核銷 · 1 筆',a.amount,coalesce(nullif(btrim(p_note),''),'核銷代墊（'||a.employee_name||'）'),null,'confirmed',v_actor,v_name,v_actor,now(),'代墊核銷')
    returning id into v_expense;
    update public.employee_advances set status='settled',settled_at=now(),settled_by=v_actor,expense_report_id=v_expense where id=a.id and organization_id=v_org and status='open';
    if not found then raise exception '代墊狀態已變更'; end if;
    v_ids:=array_append(v_ids,v_expense);
  end loop;
  return v_ids;
end; $$;
revoke all on function public.settle_employee_advances_atomic(uuid[],text) from public,anon;
grant execute on function public.settle_employee_advances_atomic(uuid[],text) to authenticated;
notify pgrst,'reload schema';
