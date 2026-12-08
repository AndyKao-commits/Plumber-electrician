-- CI-only simulation of the eight named policies and two triggers from PR120.
-- Actual definitions will be replaced by the corresponding candidate migration.
create policy photo_uploads_read_guard on public.photo_uploads as restrictive for select to authenticated using(false);
create policy photo_uploads_update_guard on public.photo_uploads as restrictive for update to authenticated using(false) with check(false);
create policy photo_uploads_delete_guard on public.photo_uploads as restrictive for delete to authenticated using(false);
create policy photo_uploads_insert_guard on public.photo_uploads as restrictive for insert to authenticated with check(false);
create policy site_photos_read_guard on storage.objects as restrictive for select to authenticated using(false);
create policy site_photos_delete_guard on storage.objects as restrictive for delete to authenticated using(false);
create policy site_photos_update_guard on storage.objects as restrictive for update to authenticated using(false) with check(false);
create policy attendance_corrections_pending_insert_guard on public.attendance_corrections as restrictive for insert to authenticated with check(false);
create or replace function public.ci_legacy_guard() returns trigger language plpgsql as $guard$ begin return new; end $guard$;
create trigger trg_guard_photo_identity before update on public.photo_uploads for each row execute function public.ci_legacy_guard();
create trigger trg_guard_attendance_correction_operation before update on public.attendance_corrections for each row execute function public.ci_legacy_guard();
create function public.get_site_purge_preview(p_site uuid) returns jsonb language sql as 'select null::jsonb';
create function public.prepare_site_purge(p_site uuid,p_preview jsonb) returns void language plpgsql as $x$ begin return; end $x$;
create function public.purge_site_with_history(p_site uuid,p_site_name text,p_preview jsonb) returns void language plpgsql as $x$ begin return; end $x$;
grant execute on function public.get_site_purge_preview(uuid),public.prepare_site_purge(uuid,jsonb),public.purge_site_with_history(uuid,text,jsonb) to authenticated;

-- Legacy quotations before retirement (CI only).
insert into public.organizations(id,name) values('a2990000-0000-4000-8000-000000000001','CI ERP retirement');
insert into public.profiles(id,organization_id,name,role,access_template) values
 ('b2990000-0000-4000-8000-000000000001','a2990000-0000-4000-8000-000000000001','CI owner','boss','owner');
select set_config('request.jwt.claim.sub','b2990000-0000-4000-8000-000000000001',false);
insert into public.sites(id,organization_id,name) values('c2990000-0000-4000-8000-000000000001','a2990000-0000-4000-8000-000000000001','CI existing site');
insert into public.repair_cases(id,organization_id,site_id,title,problem_description,status,created_by) values
 ('d2990000-0000-4000-8000-000000000001','a2990000-0000-4000-8000-000000000001','c2990000-0000-4000-8000-000000000001','CI linked repair','CI repair','closed',auth.uid()),
 ('d2990000-0000-4000-8000-000000000002','a2990000-0000-4000-8000-000000000001',null,'CI standalone repair','CI repair','closed',auth.uid());
insert into public.quotations(id,organization_id,repair_case_id,title,tax_mode,workflow_status,quote_number,customer_name,created_by) values
 ('e2990000-0000-4000-8000-000000000001','a2990000-0000-4000-8000-000000000001','d2990000-0000-4000-8000-000000000001','CI linked quote','zero','editing','CI-ERP-LINK','CI customer',auth.uid()),
 ('e2990000-0000-4000-8000-000000000002','a2990000-0000-4000-8000-000000000001','d2990000-0000-4000-8000-000000000002','CI standalone quote','zero','editing','CI-ERP-KEEP','CI customer',auth.uid());
select set_config('request.jwt.claim.sub','',false);
