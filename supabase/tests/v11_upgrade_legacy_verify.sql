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
  if has_function_privilege('authenticated',signature,'execute') or has_function_privilege('anon',signature,'execute') or has_function_privilege('service_role',signature,'execute') then raise exception 'legacy purge remains callable: %',signature; end if;
 end loop;
end $check$;
drop function public.ci_legacy_guard();
