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

-- Separate ordinary receipt submission from manager-only confirmation.
drop policy if exists cash_receipt_reports_org_all on public.cash_receipt_reports;
create policy cash_receipt_reports_read_own_or_manager on public.cash_receipt_reports for select to authenticated
using (organization_id=public.current_user_org_id() and (reported_by=auth.uid() or public.current_user_is_boss_like()));
create policy cash_receipt_reports_insert_own on public.cash_receipt_reports for insert to authenticated
with check (organization_id=public.current_user_org_id() and reported_by=auth.uid()
 and (public.current_user_is_boss_like() or (status='pending_confirm' and confirmed_by is null and confirmed_at is null)));
create policy cash_receipt_reports_update_manager on public.cash_receipt_reports for update to authenticated
using (organization_id=public.current_user_org_id() and public.current_user_is_boss_like())
with check (organization_id=public.current_user_org_id() and public.current_user_is_boss_like());
create policy cash_receipt_reports_delete_manager on public.cash_receipt_reports for delete to authenticated
using (organization_id=public.current_user_org_id() and public.current_user_is_boss_like() and status='cancelled');
notify pgrst,'reload schema';
