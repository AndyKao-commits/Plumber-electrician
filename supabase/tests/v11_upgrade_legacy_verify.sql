-- Validate the replacements and revoke operations after the full migration sequence.
do $check$
declare signature text;
begin
 if (select count(*) from pg_policies where (schemaname,tablename,policyname) in (
 ('public','photo_uploads','photo_uploads_read_guard'),('public','photo_uploads','photo_uploads_update_guard'),('public','photo_uploads','photo_uploads_delete_guard'),('public','photo_uploads','photo_uploads_insert_guard'),
 ('storage','objects','site_photos_read_guard'),('storage','objects','site_photos_delete_guard'),('storage','objects','site_photos_update_guard'),
 ('public','attendance_corrections','attendance_corrections_pending_insert_guard')))<>8 then raise exception 'legacy policy replacement incomplete'; end if;
 if exists(select 1 from pg_policies where policyname in ('photo_uploads_read_guard','photo_uploads_update_guard','photo_uploads_delete_guard','photo_uploads_insert_guard','site_photos_read_guard','site_photos_delete_guard','site_photos_update_guard','attendance_corrections_pending_insert_guard') and (qual='false' or with_check='false')) then raise exception 'legacy placeholder policy survived'; end if;
 if (select count(*) from pg_trigger where tgname in ('trg_guard_photo_identity','trg_guard_attendance_correction_operation') and tgfoid in ('public.guard_photo_identity()'::regprocedure,'public.guard_attendance_correction_operation()'::regprocedure))<>2 then raise exception 'legacy trigger replacement incomplete'; end if;
 foreach signature in array array['public.get_site_purge_preview(uuid)','public.prepare_site_purge(uuid,jsonb)','public.purge_site_with_history(uuid,text,jsonb)'] loop
  if to_regprocedure(signature) is not null then raise exception 'retired purge function still exists: %',signature; end if;
 end loop;
end $check$;
drop function public.ci_legacy_guard();

do $retired$
declare t text;
begin
 foreach t in array array['purchases','emergency_limit_events','materials','petty_cash_accounts','petty_cash_top_up_requests','petty_cash_disbursements','petty_cash_ledger_entries','customers','customer_contacts','customer_site_links','repair_cases','repair_assignments','repair_visits','warranties','warranty_assessments','complaints','related_repair_cases','material_usages','material_units','material_serials','stock_locations','stock_balances','stock_reservations','stock_movements','suppliers'] loop
  if to_regclass('public.'||t) is not null then raise exception 'retired table exists: %',t; end if;
 end loop;
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='quotations' and column_name='repair_case_id') then raise exception 'retired quote FK exists'; end if;
 if not exists(select 1 from public.quotations where id='e2990000-0000-4000-8000-000000000001' and project_id='c2990000-0000-4000-8000-000000000001' and customer_name='CI customer')
 or not exists(select 1 from public.quotations where id='e2990000-0000-4000-8000-000000000002' and project_id is null and customer_name='CI customer')
 then raise exception 'historical quote lost or reassigned'; end if;
end $retired$;
begin;
set local role service_role;
do $$ begin
 begin execute 'insert into public.purchases default values'; raise exception 'retired service write allowed'; exception when undefined_table then null; end;
end $$;
reset role;
set local role authenticated;
do $$ begin
 begin execute 'insert into public.materials default values'; raise exception 'retired client write allowed'; exception when undefined_table then null; end;
end $$;
rollback;

do $marker$
begin
 if to_regclass('private.v11_retired_erp_marker') is null then raise exception 'ERP retirement marker missing'; end if;
 if has_table_privilege('authenticated','private.v11_retired_erp_marker','INSERT')
 or has_table_privilege('service_role','private.v11_retired_erp_marker','DELETE')
 or has_table_privilege('anon','private.v11_retired_erp_marker','SELECT') then raise exception 'retirement marker exposed'; end if;
end $marker$;
