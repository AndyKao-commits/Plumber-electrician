-- Explicit, scoped purge of one closed site. No data is removed by this migration.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.site_purge_context (
  transaction_id bigint primary key,
  site_id uuid not null,
  actor_id uuid not null
);
revoke all on private.site_purge_context from public, anon, authenticated;

create or replace function private.site_purge_active(p_site uuid)
returns boolean language sql volatile security definer set search_path=public,private,pg_temp as $$
  select exists (
    select 1 from private.site_purge_context
    where transaction_id=txid_current() and site_id=p_site and actor_id=auth.uid()
  )
$$;
revoke all on function private.site_purge_active(uuid) from public,anon,authenticated;

-- These immutable history guards remain intact for all ordinary writes.
-- A validated site purge can remove only versions/documents of its own quotes.
create or replace function public.protect_quotation_version_immutable()
returns trigger language plpgsql security definer set search_path=public,private,pg_temp as $$
begin
  if tg_op='DELETE' then
    if exists (
      select 1 from public.quotations q where q.id=old.quotation_id
      and private.site_purge_active(coalesce(q.project_id, (select r.site_id from public.repair_cases r where r.id=q.repair_case_id)))
    ) then return old; end if;
    raise exception 'quotation versions cannot be hard-deleted';
  end if;
  if tg_op='UPDATE' then
    if new.snapshot is distinct from old.snapshot
      or new.version_no is distinct from old.version_no
      or new.quote_number is distinct from old.quote_number
      or new.quotation_id is distinct from old.quotation_id
      or new.organization_id is distinct from old.organization_id
      or new.exported_at is distinct from old.exported_at
      or new.exported_by is distinct from old.exported_by
      or new.export_format is distinct from old.export_format
    then raise exception 'quotation version content is immutable'; end if;
    return new;
  end if;
  return new;
end $$;

create or replace function public.protect_issued_billing_document()
returns trigger language plpgsql security definer set search_path=public,private,pg_temp as $$
begin
 if tg_op='DELETE' then
  if exists (
    select 1 from public.quotations q where q.id=old.quotation_id
    and private.site_purge_active(coalesce(q.project_id, (select r.site_id from public.repair_cases r where r.id=q.repair_case_id)))
  ) then return old; end if;
  if old.status in ('issued','void') then raise exception '正式或作廢請款文件不可刪除'; end if;
  return old;
 end if;
 if old.status='void' then
  if new is distinct from old then raise exception '作廢請款文件不可修改'; end if;
 elsif old.status='issued' then
  if (to_jsonb(new)-array['status','updated_at','voided_at','voided_by']) is distinct from
     (to_jsonb(old)-array['status','updated_at','voided_at','voided_by']) then
   raise exception '正式請款文件內容不可修改';
  end if;
  if new.status='void' then
   if exists(select 1 from public.payment_allocations where billing_document_id=old.id)
      or exists(select 1 from public.advance_applications where billing_document_id=old.id) then
    raise exception '已有收款或預收抵充關聯，不可直接處理';
   end if;
   new.voided_at:=now();
   new.voided_by:=auth.uid();
   update public.billing_milestones set status='planned',updated_at=now()
   where id=old.milestone_id and organization_id=old.organization_id and status='billed';
  elsif new.status is distinct from old.status or new.voided_at is distinct from old.voided_at or new.voided_by is distinct from old.voided_by then
   raise exception '正式請款文件狀態不可變更';
  end if;
 end if;
 return new;
end $$;

create or replace function public.get_site_purge_preview(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path=public,private,storage,pg_temp as $$
declare v_site public.sites%rowtype; v_counts jsonb; v_nested jsonb; v_files jsonb; v_conflict text;
begin
 if auth.uid() is null or not public.current_user_feature_enabled('site_delete') then
   raise exception '無權檢查案件刪除';
 end if;
 select * into v_site from public.sites where id=p_site and organization_id=public.current_user_org_id();
 if not found then raise exception '找不到案件'; end if;
 v_counts:=public.get_site_history_counts(p_site);
 select jsonb_build_object(
  'billing_documents', (select count(*) from public.billing_documents where quotation_id in
    (select id from public.quotations where project_id=p_site or repair_case_id in
      (select id from public.repair_cases where site_id=p_site))),
  'quotation_versions', (select count(*) from public.quotation_versions where quotation_id in
    (select id from public.quotations where project_id=p_site or repair_case_id in
      (select id from public.repair_cases where site_id=p_site))),
  'payment_allocations', (select count(*) from public.payment_allocations where billing_document_id in
    (select id from public.billing_documents where quotation_id in (select id from public.quotations where project_id=p_site))),
  'advance_applications', (select count(*) from public.advance_applications where billing_document_id in
    (select id from public.billing_documents where quotation_id in (select id from public.quotations where project_id=p_site))),
  'attendance_corrections', (select count(*) from public.attendance_corrections where original_site_id=p_site or proposed_site_id=p_site or effective_site_id=p_site or attendance_id in
    (select id from public.attendance where site_id=p_site))
 ) into v_nested;
 select coalesce(jsonb_agg(path order by path),'[]'::jsonb) into v_files from (
  select distinct path from (
   select storage_path as path from public.photo_uploads where site_id=p_site
   union all select receipt_photo_path from public.expense_reports where site_id=p_site
   union all select receipt_photo_path from public.employee_advances where site_id=p_site or expense_report_id in
      (select id from public.expense_reports where site_id=p_site)
   union all select proof_photo_path from public.cash_receipt_reports where site_id=p_site or quotation_id in
      (select id from public.quotations where project_id=p_site or repair_case_id in
        (select id from public.repair_cases where site_id=p_site))
  ) raw_paths where path is not null and path <> ''
 ) distinct_paths;
 if v_site.status <> 'closed' then v_conflict:='請先結案，再執行永久刪除'; end if;
 if exists(select 1 from public.quotations q join public.repair_cases r on r.id=q.repair_case_id
   where r.site_id=p_site and q.project_id is not null and q.project_id<>p_site) then
   v_conflict:='維修案件的報價同時關聯其他工地，請先檢查';
 end if;
 if exists(select 1 from public.cash_receipt_reports c where c.quotation_id in
     (select id from public.quotations where project_id=p_site)
     and c.site_id is not null and c.site_id<>p_site) then
   v_conflict:='收款同時關聯其他工地，請先檢查';
 end if;
 if exists(select 1 from public.employee_advances a join public.expense_reports e on e.id=a.expense_report_id
   where e.site_id=p_site and a.site_id is not null and a.site_id<>p_site) then
   v_conflict:='代墊同時關聯其他工地，請先檢查';
 end if;
 if exists(select 1 from public.payment_allocations a
   join public.customer_payments p on p.id=a.payment_id
   join public.billing_documents b on b.id=a.billing_document_id
   join public.quotations qp on qp.id=p.quotation_id
   join public.quotations qb on qb.id=b.quotation_id
   where (qp.project_id=p_site and qb.project_id is distinct from p_site)
      or (qb.project_id=p_site and qp.project_id is distinct from p_site)) then
   v_conflict:='收款分配同時關聯其他工地，請先檢查';
 end if;
 if exists(select 1 from public.advance_applications a
   join public.customer_advances c on c.id=a.advance_id
   join public.billing_documents b on b.id=a.billing_document_id
   join public.quotations qc on qc.id=c.quotation_id
   join public.quotations qb on qb.id=b.quotation_id
   where (qc.project_id=p_site and qb.project_id is distinct from p_site)
      or (qb.project_id=p_site and qc.project_id is distinct from p_site)) then
   v_conflict:='預收抵充同時關聯其他工地，請先檢查';
 end if;
 if exists(select 1 from public.employee_advances a join public.expense_reports e on e.id=a.expense_report_id
   where a.site_id=p_site and e.site_id is distinct from p_site) then
   v_conflict:='代墊核銷同時關聯其他工地，請先檢查';
 end if;
 if exists(select 1 from public.location_checkins l join public.attendance a on a.id=l.attendance_id
   where a.site_id=p_site and l.site_id is not null and l.site_id<>p_site) then
   v_conflict:='地點紀錄同時關聯其他工地，請先檢查';
 end if;
 if exists(select 1 from public.temporary_locations t where t.merged_into_site_id=p_site and (
   exists(select 1 from public.expense_reports e where e.temporary_location_id=t.id and e.site_id is distinct from p_site)
   or exists(select 1 from public.cash_receipt_reports c where c.temporary_location_id=t.id and c.site_id is distinct from p_site)
   or exists(select 1 from public.employee_advances a where a.temporary_location_id=t.id and a.site_id is distinct from p_site)
 )) then v_conflict:='暫存地點仍由其他案件使用，請先檢查'; end if;
 return jsonb_build_object('site_id',p_site,'site_name',v_site.name,'version',v_site.version,
   'counts',v_counts,'nested',v_nested,'storage_paths',v_files,'block_reason',v_conflict);
end $$;
revoke all on function public.get_site_purge_preview(uuid) from public,anon;
grant execute on function public.get_site_purge_preview(uuid) to authenticated;

create or replace function public.purge_site_with_history(p_site uuid,p_site_name text,p_preview jsonb)
returns jsonb language plpgsql security definer set search_path=public,private,storage,pg_temp as $$
declare v_preview jsonb; v_paths text[]; v_org uuid; v_quote_ids uuid[]; v_target_ids text[];
begin
 if auth.uid() is null or not public.current_user_feature_enabled('site_delete') then
   raise exception '無權永久刪除案件';
 end if;
 select organization_id into v_org from public.sites where id=p_site
   and organization_id=public.current_user_org_id() for update;
 if not found then raise exception '找不到案件'; end if;
 v_preview:=public.get_site_purge_preview(p_site);
 if not exists(select 1 from private.site_purge_grants where actor_id=auth.uid() and site_id=p_site and expires_at>now() and preview=v_preview) then
   raise exception '刪除確認已失效，請重新檢查案件';
 end if;
 if v_preview->>'block_reason' is not null then raise exception '%',v_preview->>'block_reason'; end if;
 if p_site_name is distinct from v_preview->>'site_name' then raise exception '案件名稱不符，已取消刪除'; end if;
 if p_preview is distinct from v_preview then raise exception '案件關聯資料已變更，請重新檢查後確認'; end if;
 select coalesce(array_agg(value),'{}'::text[]) into v_paths from jsonb_array_elements_text(v_preview->'storage_paths') value;
 if exists(select 1 from storage.objects where bucket_id='site-photos' and name=any(v_paths)) then
   raise exception '雲端檔案尚未全部刪除，請重試';
 end if;
 -- A storage path must not be referenced by another site's metadata.
 if exists(select 1 from public.photo_uploads where storage_path=any(v_paths) and site_id is not null and site_id<>p_site)
   or exists(select 1 from public.expense_reports where receipt_photo_path=any(v_paths) and site_id is distinct from p_site)
   or exists(select 1 from public.cash_receipt_reports where proof_photo_path=any(v_paths) and site_id is distinct from p_site)
   or exists(select 1 from public.employee_advances where receipt_photo_path=any(v_paths)
     and site_id is distinct from p_site and expense_report_id not in
       (select id from public.expense_reports where site_id=p_site)) then
   raise exception '檔案同時被其他案件引用，已取消刪除';
 end if;
 insert into private.site_purge_context(transaction_id,site_id,actor_id) values(txid_current(),p_site,auth.uid());
 select coalesce(array_agg(id),'{}'::uuid[]) into v_quote_ids from public.quotations
   where project_id=p_site or repair_case_id in (select id from public.repair_cases where site_id=p_site);
 select coalesce(array_agg(id::text),'{}'::text[]) into v_target_ids from (
   select p_site as id
   union select unnest(v_quote_ids)
   union select id from public.expense_reports where site_id=p_site
   union select id from public.cash_receipt_reports where site_id=p_site or quotation_id=any(v_quote_ids)
   union select id from public.attendance where site_id=p_site
   union select id from public.photo_uploads where site_id=p_site
   union select id from public.repair_cases where site_id=p_site
   union select id from public.billing_documents where quotation_id=any(v_quote_ids)
   union select id from public.quotation_versions where quotation_id=any(v_quote_ids)
   union select id from public.employee_advances where site_id=p_site or expense_report_id in (select id from public.expense_reports where site_id=p_site)
   union select id from public.salary_entries where site_id=p_site
   union select id from public.purchases where site_id=p_site
   union select id from public.construction_reports where site_id=p_site
   union select id from public.daily_logs where site_id=p_site
   union select id from public.site_defects where site_id=p_site
   union select id from public.temporary_locations where merged_into_site_id=p_site
 ) target_rows;
 delete from public.advance_applications where billing_document_id in
   (select id from public.billing_documents where quotation_id=any(v_quote_ids))
   or advance_id in (select id from public.customer_advances where quotation_id=any(v_quote_ids));
 delete from public.payment_allocations where billing_document_id in
   (select id from public.billing_documents where quotation_id=any(v_quote_ids))
   or payment_id in (select id from public.customer_payments where quotation_id=any(v_quote_ids));
 delete from public.cash_receipt_reports where site_id=p_site or quotation_id=any(v_quote_ids);
 delete from public.employee_advances where site_id=p_site or expense_report_id in
   (select id from public.expense_reports where site_id=p_site);
 delete from public.expense_reports where site_id=p_site;
 delete from public.emergency_limit_events where purchase_id in
   (select id from public.purchases where site_id=p_site);
 delete from public.purchases where site_id=p_site;
 delete from public.billing_documents where quotation_id=any(v_quote_ids);
 delete from public.quotation_versions where quotation_id=any(v_quote_ids);
 delete from public.quotations where id=any(v_quote_ids);
 delete from public.repair_cases where site_id=p_site;
 delete from public.attendance_corrections where original_site_id=p_site
   or proposed_site_id=p_site or effective_site_id=p_site
   or attendance_id in (select id from public.attendance where site_id=p_site);
 delete from public.location_checkins where site_id=p_site
   or attendance_id in (select id from public.attendance where site_id=p_site);
 delete from public.attendance where site_id=p_site;
 delete from public.salary_entries where site_id=p_site;
 delete from public.construction_reports where site_id=p_site;
 delete from public.photo_uploads where site_id=p_site or storage_path=any(v_paths);
 delete from public.daily_logs where site_id=p_site;
 delete from public.site_defects where site_id=p_site;
 delete from public.temporary_locations where merged_into_site_id=p_site;
 delete from public.site_members where site_id=p_site;
 delete from public.line_flow_drafts where organization_id=v_org and draft_payload::text like '%'||p_site::text||'%';
 delete from public.notices where organization_id=v_org and href like '%'||p_site::text||'%';
 delete from public.notification_outbox where organization_id=v_org and (href like '%'||p_site::text||'%' or payload::text like '%'||p_site::text||'%');
 delete from public.sync_operations where organization_id=v_org and (server_resource_id=any(v_target_ids) or payload::text like '%'||p_site::text||'%');
 delete from public.audit_logs where organization_id=v_org and target_id=any(v_target_ids);
 delete from public.sites where id=p_site and organization_id=v_org;
 if not found then raise exception '刪除案件失敗'; end if;
 delete from private.site_purge_context where transaction_id=txid_current();
 delete from private.site_purge_grants where actor_id=auth.uid() and site_id=p_site;
 return jsonb_build_object('deleted',true,'site_id',p_site);
end $$;
revoke all on function public.purge_site_with_history(uuid,text,jsonb) from public,anon;
grant execute on function public.purge_site_with_history(uuid,text,jsonb) to authenticated;

-- Five-minute, actor-bound approval for deleting linked Storage files before
-- the database transaction. Only paths from a fresh, closed-site preview qualify.
create table if not exists private.site_purge_grants (
  actor_id uuid not null,
  site_id uuid not null,
  preview jsonb not null,
  expires_at timestamptz not null,
  primary key(actor_id,site_id)
);
revoke all on private.site_purge_grants from public,anon,authenticated;

create or replace function private.site_purge_path_allowed(p_path text)
returns boolean language sql stable security definer set search_path=public,private,pg_temp as $$
 select exists (
   select 1 from private.site_purge_grants g
   join public.sites s on s.id=g.site_id and s.organization_id=public.current_user_org_id()
   where g.actor_id=auth.uid() and g.expires_at>now()
   and s.status='closed' and g.preview->'storage_paths' ? p_path
   and public.current_user_feature_enabled('site_delete')
 )
$$;
revoke all on function private.site_purge_path_allowed(text) from public,anon,authenticated;

create or replace function public.prepare_site_purge(p_site uuid,p_preview jsonb)
returns boolean language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_preview jsonb; v_paths text[];
begin
 if auth.uid() is null or not public.current_user_feature_enabled('site_delete') then
   raise exception '無權永久刪除案件';
 end if;
 v_preview:=public.get_site_purge_preview(p_site);
 if v_preview->>'block_reason' is not null then raise exception '%',v_preview->>'block_reason'; end if;
 if p_preview is distinct from v_preview then raise exception '案件關聯資料已變更，請重新檢查後確認'; end if;
 select coalesce(array_agg(value),'{}'::text[]) into v_paths from jsonb_array_elements_text(v_preview->'storage_paths') value;
 if exists(select 1 from public.photo_uploads where storage_path=any(v_paths) and site_id is not null and site_id<>p_site)
   or exists(select 1 from public.expense_reports where receipt_photo_path=any(v_paths) and site_id is distinct from p_site)
   or exists(select 1 from public.cash_receipt_reports where proof_photo_path=any(v_paths) and site_id is distinct from p_site)
   or exists(select 1 from public.employee_advances where receipt_photo_path=any(v_paths)
      and site_id is distinct from p_site and expense_report_id not in
      (select id from public.expense_reports where site_id=p_site)) then
   raise exception '檔案同時被其他案件引用，已取消刪除';
 end if;
 insert into private.site_purge_grants(actor_id,site_id,preview,expires_at)
 values(auth.uid(),p_site,v_preview,now()+interval '5 minutes')
 on conflict(actor_id,site_id) do update set preview=excluded.preview,expires_at=excluded.expires_at;
 return true;
end $$;
revoke all on function public.prepare_site_purge(uuid,jsonb) from public,anon;
grant execute on function public.prepare_site_purge(uuid,jsonb) to authenticated;

-- Keep ordinary photo/finance evidence protections; the approved manager
-- may delete only the exact files listed for the one pending site purge.
create or replace function public.photo_path_allowed(p_path text, p_write boolean default false)
returns boolean language plpgsql stable security definer set search_path=public,private,pg_temp as $$
declare own_path boolean; manager boolean; finance boolean;
begin
 if auth.uid() is null or split_part(p_path,'/',1) is distinct from public.current_user_org_id()::text then return false; end if;
 if p_write and private.site_purge_path_allowed(p_path) then return true; end if;
 own_path:=split_part(p_path,'/',2)=auth.uid()::text;
 manager:=coalesce(public.current_user_is_boss_like(),false);
 finance:=public.photo_path_is_finance(p_path);
 if finance then
  if p_write then
   if exists(select 1 from public.expense_reports e where e.receipt_photo_path=p_path)
    or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=p_path)
    or exists(select 1 from public.employee_advances a where a.receipt_photo_path=p_path) then return false; end if;
  end if;
  return own_path or manager;
 end if;
 if own_path and not exists(select 1 from public.photo_uploads p where p.storage_path=p_path) then return true; end if;
 if not public.current_user_feature_enabled('photos') then return false; end if;
 if p_write and not (own_path or manager) then return false; end if;
 return exists(select 1 from public.photo_uploads p where p.storage_path=p_path and p.organization_id=public.current_user_org_id()
  and (public.photo_site_allowed(p.site_id) or (p.site_id is null and (own_path or manager))))
  or (own_path and not exists(select 1 from public.photo_uploads p where p.storage_path=p_path));
end $$;

notify pgrst,'reload schema';
