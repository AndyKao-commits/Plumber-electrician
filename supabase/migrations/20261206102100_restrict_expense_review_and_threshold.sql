-- Restrict expense review while preserving the configured small-expense exemption.
drop policy if exists expense_reports_org_all on public.expense_reports;
create policy expense_reports_read_own_or_manager on public.expense_reports for select to authenticated
using (organization_id=public.current_user_org_id() and (reported_by=auth.uid() or public.current_user_is_boss_like()));
create policy expense_reports_insert_own on public.expense_reports for insert to authenticated
with check (organization_id=public.current_user_org_id() and reported_by=auth.uid() and amount>0
 and (public.current_user_is_boss_like()
 or (status='pending_review' and reviewed_by is null and reviewed_at is null and review_note is null)
 or (status='confirmed' and reviewed_by=auth.uid() and reviewed_at is not null
 and amount < coalesce((select s.report_review_threshold_ntd from public.org_spend_settings s where s.organization_id=expense_reports.organization_id),3000))));
create policy expense_reports_update_manager on public.expense_reports for update to authenticated
using (organization_id=public.current_user_org_id() and public.current_user_is_boss_like())
with check (organization_id=public.current_user_org_id() and public.current_user_is_boss_like());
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
      or new.report_review_threshold_ntd is distinct from 3000::numeric
      or new.emergency_single_limit_ntd is distinct from 5000::numeric
      or new.emergency_daily_limit_ntd is distinct from 10000::numeric
      or new.daily_purchase_limit_ntd is distinct from 0::numeric then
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
