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
create trigger trg_guard_settlement_expense before update or delete on public.expense_reports
for each row execute function public.guard_settlement_expense();
