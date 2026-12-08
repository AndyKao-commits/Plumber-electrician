-- Retire the remaining advanced ERP direct client business operations.
-- Some historical installations never installed all optional ERP tables.
-- No table creation, row deletion, foreign key changes, or service-role changes.
do $guard$
declare t text;
begin
 foreach t in array array['customers','customer_contacts','customer_site_links','repair_cases','repair_assignments','repair_visits','warranties','warranty_assessments','complaints','related_repair_cases','material_usages','material_units','material_serials','stock_locations','stock_balances','stock_reservations','stock_movements','suppliers'] loop
  if to_regclass(format('public.%I',t)) is null then
   raise notice 'Optional retired ERP table absent: %', t;
   continue;
  end if;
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
