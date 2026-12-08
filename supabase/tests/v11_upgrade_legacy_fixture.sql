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
