-- Explicit online delete intent; never a queue or a background job.
-- Storage API removes objects, PostgreSQL only checks their catalog entries.
alter table public.photo_uploads add column if not exists deletion_requested_at timestamptz;
alter table public.photo_uploads add column if not exists deletion_requested_by uuid;

create or replace function private.check_construction_photo_delete(p_ids uuid[])
returns void language plpgsql security invoker set search_path=public,pg_temp as $check$
declare
 v_org uuid := public.current_user_org_id();
 v_actor uuid := auth.uid();
 v_count integer;
begin
 if v_actor is null or v_org is null or not exists(select 1 from public.profiles where id=v_actor and organization_id=v_org and coalesce(account_status,'active')='active') then raise exception '無權刪除照片' using errcode='42501'; end if;
 if p_ids is null or cardinality(p_ids)=0 or array_position(p_ids,null) is not null or cardinality(p_ids)<>(select count(distinct x) from unnest(p_ids) x) then raise exception '照片識別無效'; end if;
 perform 1 from public.photo_uploads p where p.id=any(p_ids) and p.organization_id=v_org order by p.id for update;
 get diagnostics v_count=row_count;
 if v_count<>cardinality(p_ids) then raise exception '部分照片不存在或無權刪除' using errcode='42501'; end if;
 if exists(select 1 from public.photo_uploads p where p.id=any(p_ids) and (
   not public.photo_path_allowed(p.storage_path,true) or public.photo_path_is_finance(p.storage_path)
   or p.source='app-receipt' or nullif(btrim(p.storage_path),'') is null
   or exists(select 1 from public.photo_uploads other where other.storage_path=p.storage_path and other.id<>p.id)
   or exists(select 1 from public.construction_reports r where r.photo_upload_id=p.id)
 )) then raise exception '照片屬於歷史佐證或無權刪除，請聯絡管理員' using errcode='42501'; end if;
end $check$;
revoke all on function private.check_construction_photo_delete(uuid[]) from public,anon,authenticated,service_role;

create or replace function public.prepare_construction_photo_delete(p_ids uuid[])
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $prepare$
declare v_result jsonb;
begin
 perform private.check_construction_photo_delete(p_ids);
 update public.photo_uploads set deletion_requested_at=coalesce(deletion_requested_at,clock_timestamp()),deletion_requested_by=auth.uid()
 where id=any(p_ids);
 select jsonb_agg(jsonb_build_object('id',p.id,'storage_path',p.storage_path,'object_exists',
   exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=p.storage_path)) order by p.id)
 into v_result from public.photo_uploads p where p.id=any(p_ids);
 return v_result;
end $prepare$;
revoke all on function public.prepare_construction_photo_delete(uuid[]) from public,anon,authenticated;
grant execute on function public.prepare_construction_photo_delete(uuid[]) to authenticated;

create or replace function public.confirm_construction_photo_delete(p_ids uuid[])
returns integer language plpgsql security definer set search_path=public,pg_temp as $confirm$
declare v_count integer;
begin
 perform private.check_construction_photo_delete(p_ids);
 if exists(select 1 from public.photo_uploads p where p.id=any(p_ids)
 and (p.deletion_requested_at is null or p.deletion_requested_by is distinct from auth.uid()
 or exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=p.storage_path)))
 then raise exception '照片檔案尚未確認刪除，請重新整理後人工確認'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select p.organization_id,'photo.delete',auth.uid(),a.name,'photo_upload',p.id::text,
 jsonb_build_object('storagePath',p.storage_path,'siteId',p.site_id,'uploadedBy',p.uploaded_by)::text,'ok'
 from public.photo_uploads p join public.profiles a on a.id=auth.uid() where p.id=any(p_ids);
 delete from public.photo_uploads where id=any(p_ids);
 get diagnostics v_count=row_count;
 if v_count<>cardinality(p_ids) then raise exception '照片紀錄刪除未完成'; end if;
 return v_count;
end $confirm$;
revoke all on function public.confirm_construction_photo_delete(uuid[]) from public,anon,authenticated;
grant execute on function public.confirm_construction_photo_delete(uuid[]) to authenticated;

-- Keep unregistered object cleanup available, but require a recorded intent for
-- construction metadata. Financial evidence keeps its existing stricter guard.
create or replace function public.construction_photo_remove_allowed(p_path text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $allowed$
 select not exists(select 1 from public.photo_uploads p where p.storage_path=p_path)
 or (not public.photo_path_is_finance(p_path)
 and exists(select 1 from public.photo_uploads p where p.storage_path=p_path
 and p.deletion_requested_at is not null and p.deletion_requested_by=auth.uid())
 and not exists(select 1 from public.photo_uploads p join public.construction_reports r on r.photo_upload_id=p.id where p.storage_path=p_path))
$allowed$;
revoke all on function public.construction_photo_remove_allowed(text) from public,anon,authenticated;
grant execute on function public.construction_photo_remove_allowed(text) to authenticated;
create policy v11_photo_delete_intent on storage.objects as restrictive for delete to authenticated
using(bucket_id<>'site-photos' or public.construction_photo_remove_allowed(name));
create policy v11_photo_metadata_no_direct_delete on public.photo_uploads as restrictive for delete to authenticated using(false);

-- Clients cannot forge intent fields or relink a photo after deletion begins.
create or replace function public.guard_photo_delete_intent()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $guard$
begin
 if tg_op='INSERT' then
  if new.deletion_requested_at is not null or new.deletion_requested_by is not null then raise exception '照片刪除需使用正式操作'; end if;
 elsif current_user='authenticated' and (new.deletion_requested_at is distinct from old.deletion_requested_at or new.deletion_requested_by is distinct from old.deletion_requested_by or old.deletion_requested_at is not null) then
  raise exception '照片刪除確認中，不可修改';
 end if;
 return new;
end $guard$;
revoke all on function public.guard_photo_delete_intent() from public,anon,authenticated;
create trigger trg_guard_photo_delete_intent before insert or update on public.photo_uploads for each row execute function public.guard_photo_delete_intent();

create or replace function public.guard_report_photo_delete_intent()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $report$
declare v_requested timestamptz;
begin
 if new.photo_upload_id is not null then
  select deletion_requested_at into v_requested from public.photo_uploads where id=new.photo_upload_id for update;
  if v_requested is not null then raise exception '照片刪除確認中，不可新增施工回報關聯'; end if;
 end if;
 return new;
end $report$;
revoke all on function public.guard_report_photo_delete_intent() from public,anon,authenticated;
create trigger trg_guard_report_photo_delete_intent before insert or update of photo_upload_id on public.construction_reports for each row execute function public.guard_report_photo_delete_intent();
notify pgrst,'reload schema';
