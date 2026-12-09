-- Website / LIFF authenticated writes and invoker settlement RPCs audit in the
-- same transaction. Existing definer RPCs (LINE submission, receipt review,
-- site deletion, payment linkage) already write their own audit; do not duplicate.
create or replace function public.audit_authenticated_field_finance()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $audit$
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
end $audit$;
revoke all on function public.audit_authenticated_field_finance() from public,anon,authenticated,service_role;
create trigger trg_audit_authenticated_expense after insert or update or delete on public.expense_reports
for each row execute function public.audit_authenticated_field_finance();
create trigger trg_audit_authenticated_receipt after insert or update or delete on public.cash_receipt_reports
for each row execute function public.audit_authenticated_field_finance();
create trigger trg_audit_authenticated_advance after insert or update or delete on public.employee_advances
for each row execute function public.audit_authenticated_field_finance();

-- Audit UI already limits inspection to effective owners. Enforce the same
-- boundary on the database; prevent authenticated actor impersonation.
create policy v11_audit_owner_read on public.audit_logs as restrictive for select to authenticated
using (organization_id=public.current_user_org_id() and public.current_user_is_boss_like());
create policy v11_audit_actor_insert on public.audit_logs as restrictive for insert to authenticated
with check (organization_id=public.current_user_org_id() and actor_id=auth.uid());
notify pgrst,'reload schema';
