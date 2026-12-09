-- Match the existing effectiveFeatures() precedence, not legacy role labels.
create or replace function public.current_user_feature_enabled(p_feature text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce((select case
  when p_feature not in ('quotes','site_delete','photos') then false
  when p.role::text in ('boss','owner') or p.access_template='owner' then true
  when jsonb_typeof(p.permission_overrides->p_feature)='boolean' then (p.permission_overrides->>p_feature)::boolean
  when jsonb_typeof(p.features->p_feature)='boolean' then (p.features->>p_feature)::boolean
  when p_feature='quotes' then coalesce(p.access_template='admin',false)
  when p_feature='photos' then true
  else false end from public.profiles p where p.id=auth.uid()),false)
$$;
revoke all on function public.current_user_feature_enabled(text) from public,anon;
grant execute on function public.current_user_feature_enabled(text) to authenticated;


-- Finance attachments share the existing private bucket, but not the construction ACL.
create or replace function public.photo_path_is_finance(p_path text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(split_part(p_path,'/',3) like 'receipt-%',false)
 or exists(select 1 from public.photo_uploads p where p.storage_path=p_path and p.source='app-receipt')
 or exists(select 1 from public.expense_reports e where e.receipt_photo_path=p_path)
 or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=p_path)
 or exists(select 1 from public.employee_advances a where a.receipt_photo_path=p_path)
$$;
revoke all on function public.photo_path_is_finance(text) from public,anon,authenticated;

create or replace function public.photo_site_allowed(p_site uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select p_site is not null and exists(select 1 from public.sites s where s.id=p_site and s.organization_id=public.current_user_org_id())
 and (public.current_user_role() in ('boss','owner','admin')
 or not exists(select 1 from public.site_members m where m.organization_id=public.current_user_org_id())
 or exists(select 1 from public.site_members m where m.organization_id=public.current_user_org_id() and m.site_id=p_site and m.user_id=auth.uid()))
$$;
revoke all on function public.photo_site_allowed(uuid) from public,anon;
grant execute on function public.photo_site_allowed(uuid) to authenticated;

create or replace function public.photo_path_allowed(p_path text,p_write boolean default false)
returns boolean language plpgsql stable security definer set search_path=public,pg_temp as $$
declare own_path boolean; manager boolean; finance boolean;
begin
 if auth.uid() is null or split_part(p_path,'/',1) is distinct from public.current_user_org_id()::text then return false; end if;
 own_path:=split_part(p_path,'/',2)=auth.uid()::text;
 manager:=coalesce(public.current_user_is_boss_like(),false);
 finance:=public.photo_path_is_finance(p_path);
 if finance then
  if p_write then
   -- Attached financial evidence cannot be deleted through generic photo endpoints.
   if exists(select 1 from public.expense_reports e where e.receipt_photo_path=p_path)
    or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=p_path)
    or exists(select 1 from public.employee_advances a where a.receipt_photo_path=p_path) then return false; end if;
  end if;
  return own_path or manager;
 end if;
 -- Allow the uploader to clean up an object whose metadata insert failed.
 if own_path and not exists(select 1 from public.photo_uploads p where p.storage_path=p_path) then return true; end if;
 if not public.current_user_feature_enabled('photos') then return false; end if;
 if p_write and not (own_path or manager) then return false; end if;
 return exists(select 1 from public.photo_uploads p where p.storage_path=p_path and p.organization_id=public.current_user_org_id()
  and (public.photo_site_allowed(p.site_id) or (p.site_id is null and (own_path or manager))))
  or (own_path and not exists(select 1 from public.photo_uploads p where p.storage_path=p_path));
end; $$;
revoke all on function public.photo_path_allowed(text,boolean) from public,anon;
grant execute on function public.photo_path_allowed(text,boolean) to authenticated;

-- Backfill only positively identified financial evidence; never move files.
update public.photo_uploads p set source='app-receipt'
where p.source is distinct from 'app-receipt' and public.photo_path_is_finance(p.storage_path);

drop policy if exists photo_uploads_read_guard on public.photo_uploads;
create policy photo_uploads_read_guard on public.photo_uploads as restrictive for select to authenticated
using (public.photo_path_allowed(storage_path,false));
drop policy if exists photo_uploads_update_guard on public.photo_uploads;
create policy photo_uploads_update_guard on public.photo_uploads as restrictive for update to authenticated
using (public.photo_path_allowed(storage_path,true) and source is distinct from 'app-receipt') with check (public.photo_path_allowed(storage_path,true) and source is distinct from 'app-receipt');
drop policy if exists photo_uploads_delete_guard on public.photo_uploads;
create policy photo_uploads_delete_guard on public.photo_uploads as restrictive for delete to authenticated
using (public.photo_path_allowed(storage_path,true));
drop policy if exists photo_uploads_insert_guard on public.photo_uploads;
create policy photo_uploads_insert_guard on public.photo_uploads as restrictive for insert to authenticated
with check (split_part(storage_path,'/',1)=organization_id::text and split_part(storage_path,'/',2)=auth.uid()::text
 and (site_id is null or public.photo_site_allowed(site_id))
 and (case when source='app-receipt' or split_part(storage_path,'/',3) like 'receipt-%'
 then source='app-receipt' and split_part(storage_path,'/',3) like 'receipt-%'
 else public.current_user_feature_enabled('photos') end));

create or replace function public.guard_photo_identity()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if auth.uid() is not null and (new.storage_path is distinct from old.storage_path or new.source is distinct from old.source
 or new.uploaded_by is distinct from old.uploaded_by or new.organization_id is distinct from old.organization_id) then
 raise exception '照片來源及所有權不可修改'; end if;
 if auth.uid() is not null and new.site_id is distinct from old.site_id and new.site_id is not null and not public.photo_site_allowed(new.site_id) then
 raise exception '無權存取該工地'; end if;
 return new;
end; $$;
revoke all on function public.guard_photo_identity() from public,anon,authenticated;
drop trigger if exists trg_guard_photo_identity on public.photo_uploads;
create trigger trg_guard_photo_identity before update on public.photo_uploads for each row execute function public.guard_photo_identity();

drop policy if exists site_photos_read_guard on storage.objects;
create policy site_photos_read_guard on storage.objects as restrictive for select to authenticated
using (bucket_id<>'site-photos' or public.photo_path_allowed(name,false));
drop policy if exists site_photos_delete_guard on storage.objects;
create policy site_photos_delete_guard on storage.objects as restrictive for delete to authenticated
using (bucket_id<>'site-photos' or public.photo_path_allowed(name,true));
notify pgrst,'reload schema';

-- All current upload paths create new UUID objects with upsert:false.
-- Prevent authenticated clients from overwriting, moving or renaming evidence.
drop policy if exists site_photos_update_guard on storage.objects;
create policy site_photos_update_guard on storage.objects as restrictive for update to authenticated
using (bucket_id <> 'site-photos') with check (bucket_id <> 'site-photos');
notify pgrst,'reload schema';
