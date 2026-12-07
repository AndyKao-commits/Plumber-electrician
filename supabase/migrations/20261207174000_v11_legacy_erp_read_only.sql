-- V1.1 retired purchasing, material stock and petty cash direct client writes.
-- Preserve prior authenticated SELECT policies, restricted further to active same-tenant accounts.
-- Do not modify service-role privileges or historical rows. Other ERP tables are reviewed separately.
do $guard$
declare t text;
begin
 foreach t in array array['purchases','emergency_limit_events','materials','petty_cash_accounts','petty_cash_top_up_requests','petty_cash_disbursements','petty_cash_ledger_entries'] loop
  if to_regclass(format('public.%I',t)) is null then raise exception 'Expected legacy table missing: %',t; end if;
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke insert, update, delete, truncate on table public.%I from public, anon, authenticated',t);
  execute format('create policy v11_legacy_erp_no_insert on public.%I as restrictive for insert to anon,authenticated with check (false)',t);
  execute format('create policy v11_legacy_erp_no_update on public.%I as restrictive for update to anon,authenticated using (false) with check (false)',t);
  execute format('create policy v11_legacy_erp_no_delete on public.%I as restrictive for delete to anon,authenticated using (false)',t);
  execute format('create policy v11_legacy_erp_active_read on public.%I as restrictive for select to authenticated using (organization_id = (select public.current_user_org_id()))',t);
  execute format('create policy v11_legacy_erp_no_anon_read on public.%I as restrictive for select to anon using (false)',t);
 end loop;
end $guard$;
notify pgrst,'reload schema';
