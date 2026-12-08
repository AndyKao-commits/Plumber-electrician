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
