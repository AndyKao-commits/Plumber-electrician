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
  if coalesce(cardinality(p_ids),0)<>1 or array_position(p_ids,null) is not null then raise exception '請逐筆核銷代墊'; end if;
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

-- Cancel advance and its independently linked expense in one transaction.
create or replace function public.cancel_employee_advance_atomic(p_id uuid,p_note text default null)
returns uuid language plpgsql security invoker set search_path=public as $$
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
end; $$;
revoke all on function public.cancel_employee_advance_atomic(uuid,text) from public,anon;
grant execute on function public.cancel_employee_advance_atomic(uuid,text) to authenticated;
notify pgrst,'reload schema';

-- Protect linked settlement expenses at the table boundary.
create or replace function public.guard_settlement_expense()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $guard$
begin
 if exists(select 1 from public.employee_advances a where a.expense_report_id=old.id) then
  if tg_op='DELETE' then raise exception '核銷支出有代墊歷史，不可刪除'; end if;
  if exists(select 1 from public.employee_advances a where a.expense_report_id=old.id and a.status='settled')
    and (new.status is distinct from old.status or new.amount is distinct from old.amount or new.organization_id is distinct from old.organization_id or new.site_id is distinct from old.site_id) then
    raise exception '請先透過代墊取消核銷，不可直接修改核銷支出';
  end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $guard$;
revoke all on function public.guard_settlement_expense() from public,anon,authenticated;
drop trigger if exists trg_guard_settlement_expense on public.expense_reports;
create trigger trg_guard_settlement_expense before update or delete on public.expense_reports
for each row execute function public.guard_settlement_expense();

-- Prevent employee direct API settlement/approval bypass.
-- Existing service-role webhook remains governed by its own verified request path.
drop policy if exists employee_advances_update_boss on public.employee_advances;
create policy employee_advances_update_boss on public.employee_advances for update to authenticated
using (organization_id=public.current_user_org_id() and public.current_user_is_boss_like())
with check (organization_id=public.current_user_org_id() and public.current_user_is_boss_like());
drop policy if exists employee_advances_insert_own on public.employee_advances;
create policy employee_advances_insert_own on public.employee_advances for insert to authenticated
with check (organization_id=public.current_user_org_id() and employee_id=auth.uid()
 and status='open' and settled_at is null and settled_by is null and expense_report_id is null);


-- Restrict expense review while preserving the configured small-expense exemption.
drop policy if exists expense_reports_org_all on public.expense_reports;
drop policy if exists expense_reports_read_own_or_manager on public.expense_reports;
create policy expense_reports_read_own_or_manager on public.expense_reports for select to authenticated
using (organization_id=public.current_user_org_id() and (reported_by=auth.uid() or public.current_user_is_boss_like()));
drop policy if exists expense_reports_insert_own on public.expense_reports;
create policy expense_reports_insert_own on public.expense_reports for insert to authenticated
with check (organization_id=public.current_user_org_id() and reported_by=auth.uid() and amount>0
 and (public.current_user_is_boss_like()
 or (status='pending_review' and reviewed_by is null and reviewed_at is null and review_note is null)
 or (status='confirmed' and reviewed_by=auth.uid() and reviewed_at is not null
 and amount < coalesce((select s.report_review_threshold_ntd from public.org_spend_settings s where s.organization_id=expense_reports.organization_id),3000))));
drop policy if exists expense_reports_update_manager on public.expense_reports;
create policy expense_reports_update_manager on public.expense_reports for update to authenticated
using (organization_id=public.current_user_org_id() and public.current_user_is_boss_like())
with check (organization_id=public.current_user_org_id() and public.current_user_is_boss_like());
drop policy if exists expense_reports_delete_manager on public.expense_reports;
create policy expense_reports_delete_manager on public.expense_reports for delete to authenticated
using (organization_id=public.current_user_org_id() and public.current_user_is_boss_like() and status='cancelled');

-- The threshold itself is an authorization boundary: only effective owners may change it.
create or replace function public.guard_org_spend_settings_write()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if auth.uid() is not null and not coalesce(public.current_user_is_boss_like(),false) then
   raise exception '僅管理員可修改組織支出設定';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end; $$;
revoke all on function public.guard_org_spend_settings_write() from public,anon,authenticated;
drop trigger if exists trg_guard_org_spend_settings_write on public.org_spend_settings;
create trigger trg_guard_org_spend_settings_write before update or delete on public.org_spend_settings
for each row execute function public.guard_org_spend_settings_write();
-- Allow default bootstrap insert, but never allow non-admins to set their own approval threshold.
create or replace function public.guard_org_spend_settings_insert()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if auth.uid() is not null and not coalesce(public.current_user_is_boss_like(),false) then
   if new.organization_id is distinct from public.current_user_org_id()
      or new.report_review_threshold_ntd is distinct from 3000::numeric then
     raise exception '無權設定組織審核門檻';
   end if;
 end if;
 return new;
end; $$;
revoke all on function public.guard_org_spend_settings_insert() from public,anon,authenticated;
drop trigger if exists trg_guard_org_spend_settings_insert on public.org_spend_settings;
create trigger trg_guard_org_spend_settings_insert before insert on public.org_spend_settings
for each row execute function public.guard_org_spend_settings_insert();
notify pgrst,'reload schema';

-- Retire purchase-limit columns; ordinary expense review remains independent.
alter table public.org_spend_settings
 drop column if exists emergency_single_limit_ntd,
 drop column if exists emergency_daily_limit_ntd,
 drop column if exists daily_purchase_limit_ntd;
comment on table public.org_spend_settings is 'Field expense review settings; employee advances are manually settled.';
comment on column public.org_spend_settings.report_review_threshold_ntd is 'Ordinary expense review threshold; not an advance settlement rule.';
notify pgrst,'reload schema';
