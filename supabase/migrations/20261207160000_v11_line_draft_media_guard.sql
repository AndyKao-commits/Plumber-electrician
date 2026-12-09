-- LINE service-role cancellation uses a scoped, checked deletion intent.
-- Do not delete storage.objects directly: only the Storage API removes files.
create or replace function public.prepare_line_draft_media_delete(p_org uuid,p_user uuid,p_batch uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $prepare$
declare v_ids uuid[]; v_result jsonb;
begin
 if p_org is null or p_user is null or p_batch is null or not exists(select 1 from public.profiles where id=p_user and organization_id=p_org) then raise exception '草稿身分不符'; end if;
 perform 1 from public.photo_uploads p where p.organization_id=p_org and p.uploaded_by=p_user and p.batch_id=p_batch and p.status='pending' and p.source='line' order by p.id for update;
 select coalesce(array_agg(p.id order by p.id),array[]::uuid[]) into v_ids from public.photo_uploads p
 where p.organization_id=p_org and p.uploaded_by=p_user and p.batch_id=p_batch and p.status='pending' and p.source='line'
 and not public.photo_path_is_finance(p.storage_path)
 and not exists(select 1 from public.construction_reports r where r.photo_upload_id=p.id);
 if exists(select 1 from public.photo_uploads p where p.id=any(v_ids) and (
  split_part(p.storage_path,'/',1) is distinct from p_org::text or split_part(p.storage_path,'/',2) is distinct from p_user::text
  or nullif(btrim(p.storage_path),'') is null
  or exists(select 1 from public.photo_uploads other where other.storage_path=p.storage_path and other.id<>p.id)
  or (p.deletion_requested_at is not null and p.deletion_requested_by is distinct from p_user)
 )) then raise exception '草稿照片路徑或刪除身分不符'; end if;
 update public.photo_uploads set deletion_requested_at=coalesce(deletion_requested_at,clock_timestamp()),deletion_requested_by=p_user where id=any(v_ids);
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'storage_path',p.storage_path,'object_exists',
 exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=p.storage_path)) order by p.id),'[]'::jsonb) into v_result
 from public.photo_uploads p where id=any(v_ids);
 return v_result;
end $prepare$;
revoke all on function public.prepare_line_draft_media_delete(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.prepare_line_draft_media_delete(uuid,uuid,uuid) to service_role;

create or replace function public.confirm_line_draft_media_delete(p_org uuid,p_user uuid,p_batch uuid,p_ids uuid[])
returns integer language plpgsql security definer set search_path=public,pg_temp as $confirm$
declare v_count integer;
begin
 if p_ids is null or cardinality(p_ids)=0 or array_position(p_ids,null) is not null or cardinality(p_ids)<>(select count(distinct x) from unnest(p_ids) x) then raise exception '草稿照片識別無效'; end if;
 perform 1 from public.photo_uploads p where id=any(p_ids) and organization_id=p_org and uploaded_by=p_user and batch_id=p_batch and status='pending' and source='line' order by id for update;
 get diagnostics v_count=row_count;
 if v_count<>cardinality(p_ids) or exists(select 1 from public.photo_uploads p where id=any(p_ids) and (
 p.deletion_requested_at is null or p.deletion_requested_by is distinct from p_user
 or public.photo_path_is_finance(p.storage_path)
 or exists(select 1 from public.construction_reports r where r.photo_upload_id=p.id)
 or exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=p.storage_path)
 )) then raise exception '草稿照片刪除未確認'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select p.organization_id,'photo.draft_delete',p_user,a.name,'photo_upload',p.id::text,jsonb_build_object('storagePath',p.storage_path,'batchId',p.batch_id)::text,'ok'
 from public.photo_uploads p join public.profiles a on a.id=p_user where p.id=any(p_ids);
 delete from public.photo_uploads where id=any(p_ids);
 get diagnostics v_count=row_count;
 if v_count<>cardinality(p_ids) then raise exception '草稿照片刪除未完成'; end if;
 return v_count;
end $confirm$;
revoke all on function public.confirm_line_draft_media_delete(uuid,uuid,uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.confirm_line_draft_media_delete(uuid,uuid,uuid,uuid[]) to service_role;

-- Prevent LINE completion or any direct client from attaching a photo after
-- cancellation has reserved it. Existing unmodified history is untouched.
create or replace function public.guard_photo_delete_intent()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $guard$
begin
 if tg_op='INSERT' then
  if new.deletion_requested_at is not null or new.deletion_requested_by is not null then raise exception '照片刪除需使用正式操作'; end if;
 else
  if current_user in ('authenticated','service_role') and (new.deletion_requested_at is distinct from old.deletion_requested_at or new.deletion_requested_by is distinct from old.deletion_requested_by or old.deletion_requested_at is not null) then raise exception '照片刪除確認中，不可修改'; end if;
 end if;
 return new;
end $guard$;

-- A new or changed formal attachment must refer to registered, non-deleting
-- metadata and an existing Storage catalog entry. Locks serialize against deletion.
-- Unchanged legacy paths are not revalidated or rewritten.
create or replace function public.guard_finance_attachment_delete_intent()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $finance$
declare v_path text; v_old_path text; v_requested timestamptz;
begin
 if tg_table_name='cash_receipt_reports' then
  v_path:=new.proof_photo_path;
  if tg_op='UPDATE' then v_old_path:=old.proof_photo_path; end if;
 else
  v_path:=new.receipt_photo_path;
  if tg_op='UPDATE' then v_old_path:=old.receipt_photo_path; end if;
 end if;
 if nullif(btrim(v_path),'') is null or (tg_op='UPDATE' and v_path is not distinct from v_old_path) then return new; end if;
 select p.deletion_requested_at into v_requested from public.photo_uploads p
 where p.organization_id=new.organization_id and p.storage_path=v_path for update;
 if not found or v_requested is not null or not exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=v_path) then raise exception '帳務附件不存在或正在刪除，請重新確認'; end if;
 return new;
end $finance$;
revoke all on function public.guard_finance_attachment_delete_intent() from public,anon,authenticated,service_role;
create trigger trg_zz_expense_attachment_delete_intent before insert or update of receipt_photo_path on public.expense_reports for each row execute function public.guard_finance_attachment_delete_intent();
create trigger trg_zz_receipt_attachment_delete_intent before insert or update of proof_photo_path on public.cash_receipt_reports for each row execute function public.guard_finance_attachment_delete_intent();
create trigger trg_zz_advance_attachment_delete_intent before insert or update of receipt_photo_path on public.employee_advances for each row execute function public.guard_finance_attachment_delete_intent();
notify pgrst,'reload schema';
