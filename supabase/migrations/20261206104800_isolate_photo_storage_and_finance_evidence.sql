-- Photo access mirrors the existing organization/site assignment model.
-- Finance evidence remains visible only to the uploader and effective owners.
create or replace function public.can_access_site_photo(p_org uuid,p_site uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(auth.uid() is not null and p_org=public.current_user_org_id()
 and public.current_user_feature_enabled('photos')
 and (p_site is null or exists(select 1 from public.sites s where s.id=p_site and s.organization_id=p_org
 and (public.current_user_role() in ('boss','owner','admin')
 or not exists(select 1 from public.site_members m where m.organization_id=p_org)
 or exists(select 1 from public.site_members m where m.organization_id=p_org and m.site_id=p_site and m.user_id=auth.uid())))),false)
$$;
revoke all on function public.can_access_site_photo(uuid,uuid) from public,anon;
grant execute on function public.can_access_site_photo(uuid,uuid) to authenticated;

-- Backfill only positively identified legacy evidence; do not guess from image content.
update public.photo_uploads p set source='app-receipt'
where p.source='line' and (
 exists(select 1 from public.expense_reports e where e.organization_id=p.organization_id and e.receipt_photo_path=p.storage_path)
 or exists(select 1 from public.cash_receipt_reports c where c.organization_id=p.organization_id and c.proof_photo_path=p.storage_path)
 or exists(select 1 from public.employee_advances a where a.organization_id=p.organization_id and a.receipt_photo_path=p.storage_path));

create or replace function public.is_finance_photo(p_org uuid,p_path text,p_source text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(p_source='app-receipt' or p_path like '%/receipt-%'
 or exists(select 1 from public.expense_reports e where e.organization_id=p_org and e.receipt_photo_path=p_path)
 or exists(select 1 from public.cash_receipt_reports c where c.organization_id=p_org and c.proof_photo_path=p_path)
 or exists(select 1 from public.employee_advances a where a.organization_id=p_org and a.receipt_photo_path=p_path),false)
 where auth.uid() is not null and p_org=public.current_user_org_id()
$$;
revoke all on function public.is_finance_photo(uuid,text,text) from public,anon;
grant execute on function public.is_finance_photo(uuid,text,text) to authenticated;

create or replace function public.can_access_photo_object(p_path text,p_delete boolean default false)
returns boolean language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); p public.photo_uploads%rowtype;
begin
 if auth.uid() is null or v_org is null or split_part(p_path,'/',1)<>v_org::text then return false; end if;
 select * into p from public.photo_uploads where organization_id=v_org and storage_path=p_path limit 1;
 if public.is_finance_photo(v_org,p_path,p.source) then
   if p_delete and (exists(select 1 from public.expense_reports e where e.organization_id=v_org and e.receipt_photo_path=p_path)
    or exists(select 1 from public.cash_receipt_reports c where c.organization_id=v_org and c.proof_photo_path=p_path)
    or exists(select 1 from public.employee_advances a where a.organization_id=v_org and a.receipt_photo_path=p_path)) then return false; end if;
   return split_part(p_path,'/',2)=auth.uid()::text or public.current_user_is_boss_like();
 end if;
 -- An upload may need cleanup before its metadata insert succeeds.
 if p.id is null then return split_part(p_path,'/',2)=auth.uid()::text; end if;
 return public.can_access_site_photo(v_org,p.site_id)
 and (not p_delete or p.uploaded_by=auth.uid() or public.current_user_is_boss_like());
end; $$;
revoke all on function public.can_access_photo_object(text,boolean) from public,anon;
grant execute on function public.can_access_photo_object(text,boolean) to authenticated;

create policy site_photos_read_guard on storage.objects as restrictive for select to authenticated
using (bucket_id<>'site-photos' or public.can_access_photo_object(name,false));
create policy site_photos_delete_guard on storage.objects as restrictive for delete to authenticated
using (bucket_id<>'site-photos' or public.can_access_photo_object(name,true));

create policy photo_uploads_read_guard on public.photo_uploads as restrictive for select to authenticated
using (case when public.is_finance_photo(organization_id,storage_path,source)
 then uploaded_by=auth.uid() or public.current_user_is_boss_like()
 else public.can_access_site_photo(organization_id,site_id) end);
create policy photo_uploads_insert_guard on public.photo_uploads as restrictive for insert to authenticated
with check (split_part(storage_path,'/',1)=organization_id::text and split_part(storage_path,'/',2)=auth.uid()::text
 and (case when public.is_finance_photo(organization_id,storage_path,source)
 then source='app-receipt' and storage_path like '%/receipt-%'
 else public.can_access_site_photo(organization_id,site_id) end));
create policy photo_uploads_update_guard on public.photo_uploads as restrictive for update to authenticated
using (not public.is_finance_photo(organization_id,storage_path,source) and public.can_access_site_photo(organization_id,site_id)
 and (uploaded_by=auth.uid() or public.current_user_is_boss_like()))
with check (not public.is_finance_photo(organization_id,storage_path,source) and public.can_access_site_photo(organization_id,site_id)
 and (uploaded_by=auth.uid() or public.current_user_is_boss_like()));
create policy photo_uploads_delete_guard on public.photo_uploads as restrictive for delete to authenticated
using (public.can_access_photo_object(storage_path,true));
create or replace function public.guard_photo_identity()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if new.organization_id is distinct from old.organization_id or new.uploaded_by is distinct from old.uploaded_by
 or new.storage_path is distinct from old.storage_path or new.source is distinct from old.source then
 raise exception '不可變更照片來源、擁有者或儲存路徑'; end if;
 return new;
end; $$;
revoke all on function public.guard_photo_identity() from public,anon,authenticated;
create trigger trg_guard_photo_identity before update on public.photo_uploads for each row execute function public.guard_photo_identity();
notify pgrst,'reload schema';
