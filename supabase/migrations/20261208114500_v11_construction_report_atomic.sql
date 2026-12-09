-- Web construction reports and pending photo association must commit together.
-- Preserve historical rows and the existing service-role LINE photo workflow.
create or replace function public.link_report_photo_atomic()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $report$
begin
 if current_user <> 'authenticated' then return new; end if;
 if auth.uid() is null or new.author_id is distinct from auth.uid()
 or new.organization_id is distinct from public.current_user_org_id()
 or not public.photo_site_allowed(new.site_id) then
  raise exception '無權新增該工地施工回報' using errcode='42501';
 end if;
 if new.photo_upload_id is not null then
  -- Serialize claims, preserving first use of an already-linked same-site photo.
  perform 1 from public.photo_uploads
   where id=new.photo_upload_id and organization_id=new.organization_id
    and source is distinct from 'app-receipt' and deletion_requested_at is null
    and ((status='pending' and (site_id is null or site_id=new.site_id))
      or (status='linked' and site_id=new.site_id))
   for update;
  if not found or exists(select 1 from public.construction_reports
     where photo_upload_id=new.photo_upload_id) then
   raise exception '照片已處理、工地不符或無權使用，請重新選擇' using errcode='42501';
  end if;
  update public.photo_uploads set site_id=new.site_id,status='linked'
   where id=new.photo_upload_id and organization_id=new.organization_id
    and source is distinct from 'app-receipt' and deletion_requested_at is null
    and ((status='pending' and (site_id is null or site_id=new.site_id))
      or (status='linked' and site_id=new.site_id));
  if not found then
   raise exception '照片已處理、工地不符或無權使用，請重新選擇' using errcode='42501';
  end if;
 end if;
 return new;
end $report$;
revoke all on function public.link_report_photo_atomic() from public,anon,authenticated;
drop trigger if exists trg_atomic_report_photo_link on public.construction_reports;
-- Run after the existing deletion-intent guard.
drop trigger if exists trg_link_report_photo_atomic on public.construction_reports;
create trigger trg_link_report_photo_atomic before insert on public.construction_reports
for each row execute function public.link_report_photo_atomic();
notify pgrst,'reload schema';

-- Independent report deletion, phase 1: delete the report record only.
-- Preserve all photo metadata and Storage objects for explicit separate cleanup.
-- Existing site-wide purge and service-role operations remain unchanged.
create or replace function public.get_construction_report_delete_preview(p_report_id uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $preview$
declare v_row public.construction_reports%rowtype;
begin
 if auth.uid() is null or public.current_user_org_id() is null
    or not public.current_user_is_boss_like() then
  raise exception '無權刪除施工回報' using errcode='42501';
 end if;
 select r.* into v_row from public.construction_reports r
 join public.sites s on s.id=r.site_id and s.organization_id=r.organization_id
 where r.id=p_report_id and r.organization_id=public.current_user_org_id();
 if not found then raise exception '回報不存在或無權刪除' using errcode='42501'; end if;
 return jsonb_build_object('id',v_row.id,'siteId',v_row.site_id,
  'photoUploadId',v_row.photo_upload_id,'photoPreserved',v_row.photo_upload_id is not null,
  'revision',md5(to_jsonb(v_row)::text));
end $preview$;

create or replace function public.delete_construction_report_confirmed(p_report_id uuid,p_preview jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $delete$
declare v_row public.construction_reports%rowtype; v_preview jsonb;
begin
 if auth.uid() is null or public.current_user_org_id() is null
    or not public.current_user_is_boss_like() then
  raise exception '無權刪除施工回報' using errcode='42501';
 end if;
 -- Recheck the exact report under its row lock; never trust supplied IDs or counts.
 select r.* into v_row from public.construction_reports r
 join public.sites s on s.id=r.site_id and s.organization_id=r.organization_id
 where r.id=p_report_id and r.organization_id=public.current_user_org_id() for update of r;
 if not found then raise exception '回報不存在或無權刪除' using errcode='42501'; end if;
 v_preview:=public.get_construction_report_delete_preview(p_report_id);
 if p_preview is distinct from v_preview then
  raise exception '回報已變更，請重新確認';
 end if;
 delete from public.construction_reports where id=v_row.id and organization_id=v_row.organization_id;
 if not found then raise exception '施工回報刪除未完成'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select v_row.organization_id,'construction_report.delete',auth.uid(),a.name,'construction_report',
  v_row.id::text,jsonb_build_object('siteId',v_row.site_id,'authorId',v_row.author_id,
    'photoUploadId',v_row.photo_upload_id,'photoPreserved',v_row.photo_upload_id is not null)::text,'ok'
 from public.profiles a where a.id=auth.uid();
 if not found then raise exception '施工回報刪除稽核未完成'; end if;
 return v_preview;
end $delete$;
revoke all on function public.get_construction_report_delete_preview(uuid),public.delete_construction_report_confirmed(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.get_construction_report_delete_preview(uuid),public.delete_construction_report_confirmed(uuid,jsonb) to authenticated;
drop policy if exists v11_report_no_direct_delete on public.construction_reports;
create policy v11_report_no_direct_delete on public.construction_reports as restrictive for delete to authenticated using(false);
notify pgrst,'reload schema';

-- Optional explicitly confirmed report + photo operation. The report and the
-- existing photo deletion intent commit together; Storage is still a separate API.
-- Only unbatched app construction photos with exact same-site ownership qualify.
create or replace function public.delete_construction_report_with_photo_confirmed(p_report_id uuid,p_preview jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $both$
declare v_preview jsonb; v_report public.construction_reports%rowtype; v_photo public.photo_uploads%rowtype;
begin
 if auth.uid() is null or public.current_user_org_id() is null
    or not coalesce(public.current_user_is_boss_like(),false) then
  raise exception '無權刪除施工回報' using errcode='42501';
 end if;
 select * into v_report from public.construction_reports where id=p_report_id
  and organization_id=public.current_user_org_id() for update;
 if not found or v_report.photo_upload_id is null then
  raise exception '找不到可清除的回報照片' using errcode='42501';
 end if;
 select * into v_photo from public.photo_uploads where id=v_report.photo_upload_id
  and organization_id=v_report.organization_id and site_id=v_report.site_id for update;
 if not found or v_photo.source is distinct from 'app' or v_photo.batch_id is not null
  or v_photo.deletion_requested_at is not null or v_photo.status is distinct from 'linked'
  or split_part(v_photo.storage_path,'/',1) is distinct from v_report.organization_id::text
  or split_part(v_photo.storage_path,'/',2) is distinct from v_photo.uploaded_by::text
  or split_part(v_photo.storage_path,'/',3)='' or v_photo.storage_path ~ '(^|/)(\.{1,2})(/|$)'
  or position(chr(92) in v_photo.storage_path)>0
  or exists(select 1 from public.construction_reports r where r.photo_upload_id=v_photo.id and r.id<>v_report.id)
  then raise exception '照片為共用、來源不明或非一般施工照片，請改為僅刪除回報'; end if;
 v_preview:=public.delete_construction_report_confirmed(p_report_id,p_preview);
 -- Reuses existing authorization, finance-path and duplicate-path checks.
 -- Any refusal rolls back the report delete and its audit event as well.
 perform public.prepare_construction_photo_delete(array[v_photo.id]);
 return v_preview;
end $both$;
revoke all on function public.delete_construction_report_with_photo_confirmed(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.delete_construction_report_with_photo_confirmed(uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
