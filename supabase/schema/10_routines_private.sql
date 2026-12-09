-- Current production routine definitions; schema reference only.
-- NOT a migration; not safe to execute directly. Ownership and ACL are recorded separately.
-- Captured 2026-12-09. No business rows or credentials exported.

-- private.assign_attendance_site_internal(p_user_id uuid, p_org_id uuid, p_site_id uuid, p_expected_attendance_id uuid)
-- Source MD5: 87ae83617ae4ff3dd1a8fd9e1f92a3b4
CREATE OR REPLACE FUNCTION private.assign_attendance_site_internal(p_user_id uuid, p_org_id uuid, p_site_id uuid, p_expected_attendance_id uuid)
 RETURNS attendance
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 v_profile public.profiles%rowtype;
 v_site public.sites%rowtype;
 v_att public.attendance%rowtype;
 v_time timestamptz;
begin
 select * into v_profile from public.profiles where id=p_user_id and organization_id=p_org_id and coalesce(account_status,'active')='active';
 if not found then raise exception '無權登記工地' using errcode='42501'; end if;
 -- Lock parent first, matching atomic site deletion and membership replacement.
 select * into v_site from public.sites where id=p_site_id and organization_id=p_org_id for update;
 if not found then raise exception '無權存取此工地' using errcode='42501'; end if;
 if not (coalesce(v_profile.role::text,'') in ('boss','owner','admin') or coalesce(v_profile.access_template,'') in ('owner','admin'))
  and exists(select 1 from public.site_members where organization_id=p_org_id)
  and not exists(select 1 from public.site_members where organization_id=p_org_id and site_id=p_site_id and user_id=p_user_id)
 then raise exception '無權存取此工地' using errcode='42501'; end if;
 select * into v_att from public.attendance where organization_id=p_org_id and user_id=p_user_id and status='clocked_in' for update;
 if not found or (p_expected_attendance_id is not null and v_att.id is distinct from p_expected_attendance_id)
 or v_att.clock_out_at is not null or (v_att.clock_in_at at time zone 'Asia/Taipei')::date is distinct from (clock_timestamp() at time zone 'Asia/Taipei')::date
 then raise exception '請先上班再選擇工地'; end if;
 v_time:=clock_timestamp();
 update public.attendance set site_id=p_site_id,job_type='project' where id=v_att.id returning * into v_att;
 if not found then raise exception '無法更新目前工地'; end if;
 insert into public.location_checkins(organization_id,user_id,recorded_at,source,site_id,label,attendance_id)
 values(p_org_id,p_user_id,v_time,'attendance_site',p_site_id,v_site.name,v_att.id);
 return v_att;
end $function$;

-- private.auto_close_expired_attendance()
-- Source MD5: a988dff13b18404c63d61ae468d7a5ee
CREATE OR REPLACE FUNCTION private.auto_close_expired_attendance()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'private'
AS $function$
declare
  v_closed integer := 0;
begin
  update public.attendance
  set status = 'clocked_out',
      clock_out_at = public.attendance_day_end(clock_in_at),
      note = trim(coalesce(note, '') || ' [跨日自動下班]')
  where status = 'clocked_in'
    and (clock_in_at at time zone 'Asia/Taipei')::date
        < (now() at time zone 'Asia/Taipei')::date;

  get diagnostics v_closed = row_count;
  return v_closed;
end;
$function$;

-- private.billing_delete_scope(p_kind text, p_id uuid)
-- Source MD5: 849aa4ec0fda0118c9dfaa4ea1b8fa22
CREATE OR REPLACE FUNCTION private.billing_delete_scope(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_record jsonb; q uuid; sid uuid; docs uuid[]:=array[]::uuid[]; m uuid; related jsonb;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) or not coalesce(public.current_user_feature_enabled('quotes'),false)
 then raise exception '無權永久刪除請款' using errcode='42501'; end if;
 if p_kind='document' then
  select to_jsonb(d),d.quotation_id,d.milestone_id into v_record,q,m from public.billing_documents d where d.id=p_id and d.organization_id=v_org;
  docs:=array[p_id];
 elsif p_kind='milestone' then
  select to_jsonb(x),x.quotation_id,x.id into v_record,q,m from public.billing_milestones x where x.id=p_id and x.organization_id=v_org;
  select coalesce(array_agg(id order by id),array[]::uuid[]) into docs from public.billing_documents where milestone_id=p_id;
 else raise exception '未知請款刪除類型'; end if;
 if v_record is null then raise exception '找不到請款紀錄' using errcode='42501'; end if;
 select project_id into sid from public.quotations where id=q and organization_id=v_org;
 if not found or sid is null or not exists(select 1 from public.sites where id=sid and organization_id=v_org) then raise exception '請款案件關聯不一致'; end if;
 if not exists(select 1 from public.billing_milestones where id=m and quotation_id=q and organization_id=v_org)
 or exists(select 1 from public.billing_documents where id=any(docs) and (organization_id is distinct from v_org or quotation_id is distinct from q or milestone_id is distinct from m))
 or exists(select 1 from public.billing_document_items where billing_document_id=any(docs) and organization_id is distinct from v_org)
 or exists(select 1 from public.payment_allocations a left join public.customer_payments p on p.id=a.payment_id where a.billing_document_id=any(docs) and (a.organization_id is distinct from v_org or p.id is null or p.organization_id is distinct from v_org or p.quotation_id is distinct from q))
 or exists(select 1 from public.advance_applications a left join public.customer_advances p on p.id=a.advance_id where a.billing_document_id=any(docs) and (a.organization_id is distinct from v_org or p.id is null or p.organization_id is distinct from v_org or p.quotation_id is distinct from q))
 or exists(select 1 from public.customer_credit_notes where billing_document_id=any(docs) and (organization_id is distinct from v_org or quotation_id is distinct from q))
 then raise exception '請款帳務關聯不一致'; end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.kind,x.id),'[]'::jsonb) into related from (
 select 'milestone' kind,id,to_jsonb(t) payload from public.billing_milestones t where id=m
 union all select 'document',id,to_jsonb(t) from public.billing_documents t where milestone_id=m
 union all select 'item',id,to_jsonb(t) from public.billing_document_items t where billing_document_id=any(docs)
 union all select 'allocation',id,to_jsonb(t) from public.payment_allocations t where billing_document_id=any(docs)
 union all select 'application',id,to_jsonb(t) from public.advance_applications t where billing_document_id=any(docs)
 union all select 'credit',id,to_jsonb(t) from public.customer_credit_notes t where billing_document_id=any(docs)
 union all select 'advance',id,to_jsonb(t) from public.customer_advances t where id in (select advance_id from public.advance_applications where billing_document_id=any(docs))
 ) x;
 return jsonb_build_object('id',p_id,'kind',p_kind,'quotationId',q,'siteId',sid,'milestoneId',m,'documentIds',to_jsonb(docs),'description',v_record->>'title','status',v_record->>'status',
 'amount',coalesce(v_record->'amount_after_tax',v_record->'planned_amount'),
 'allocationCount',(select count(*) from public.payment_allocations where billing_document_id=any(docs)),
 'applicationCount',(select count(*) from public.advance_applications where billing_document_id=any(docs)),
 'creditCount',(select count(*) from public.customer_credit_notes where billing_document_id=any(docs)),
 'record',v_record,'related',related);
end $function$;

-- private.check_construction_photo_delete(p_ids uuid[])
-- Source MD5: a1fc276fac495a238a32b572e001509a
CREATE OR REPLACE FUNCTION private.check_construction_photo_delete(p_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
end $function$;

-- private.field_finance_delete_scope(p_kind text, p_id uuid)
-- Source MD5: dac6bf0e88287e6099b0a8775fb53b4f
CREATE OR REPLACE FUNCTION private.field_finance_delete_scope(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_row jsonb; e uuid[]:=array[]::uuid[]; r uuid[]:=array[]::uuid[]; a uuid[]:=array[]::uuid[]; v_link uuid; v_related jsonb; v_media jsonb; pay_ids uuid[]:=array[]::uuid[];
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可永久刪除收支' using errcode='42501'; end if;
 case p_kind
 when 'expense' then
  select to_jsonb(x) into v_row from public.expense_reports x where id=p_id and organization_id=v_org;
  e:=array[p_id];
  select coalesce(array_agg(id order by id),array[]::uuid[]) into a from public.employee_advances where expense_report_id=p_id;
 when 'advance' then
  select to_jsonb(x),x.expense_report_id into v_row,v_link from public.employee_advances x where id=p_id and organization_id=v_org;
  a:=array[p_id];
  if v_link is not null then e:=array[v_link]; end if;
 when 'receipt' then
  select to_jsonb(x) into v_row from public.cash_receipt_reports x where id=p_id and organization_id=v_org;
  r:=array[p_id];
 else raise exception '收支刪除類型無效';
 end case;
 if v_row is null then raise exception '找不到收支紀錄' using errcode='42501'; end if;
 if exists(select 1 from public.expense_reports where id=any(e) and organization_id is distinct from v_org)
 or exists(select 1 from public.employee_advances where id=any(a) and organization_id is distinct from v_org)
 or (select count(*) from public.expense_reports where id=any(e))<>cardinality(e)
 or exists(select 1 from public.employee_advances where expense_report_id=any(e) and not id=any(a))
 or cardinality(a)>1
 then raise exception '核銷關聯不一致，未執行刪除'; end if;
 select coalesce(array_agg(l.payment_id order by l.payment_id),array[]::uuid[]) into pay_ids from public.receipt_payment_links l where l.receipt_id=any(r);
 if exists(select 1 from public.receipt_payment_links l
 left join public.customer_payments p on p.id=l.payment_id
 join public.cash_receipt_reports x on x.id=l.receipt_id
 where l.receipt_id=any(r) and (l.organization_id is distinct from v_org or p.id is null
 or p.organization_id is distinct from v_org or p.quotation_id is distinct from x.quotation_id or p.amount is distinct from x.amount))
 or exists(select 1 from public.payment_allocations z join public.customer_payments p on p.id=z.payment_id
 left join public.billing_documents d on d.id=z.billing_document_id where z.payment_id=any(pay_ids)
 and (z.organization_id is distinct from v_org or d.id is null or d.organization_id is distinct from v_org or d.quotation_id is distinct from p.quotation_id))
 or exists(select 1 from public.customer_refunds z join public.customer_payments p on p.id=z.payment_id
 where z.payment_id=any(pay_ids) and (z.organization_id is distinct from v_org or z.quotation_id is distinct from p.quotation_id))
 then raise exception '正式付款關聯不一致，未執行刪除'; end if;
 select coalesce(jsonb_agg(to_jsonb(q) order by q.kind,q.id),'[]') into v_related from (
 select 'expense' kind,id,to_jsonb(x) payload from public.expense_reports x where id=any(e)
 union all select 'advance',id,to_jsonb(x) from public.employee_advances x where id=any(a)
 union all select 'receipt',id,to_jsonb(x) from public.cash_receipt_reports x where id=any(r)
 union all select 'payment',id,to_jsonb(x) from public.customer_payments x where id=any(pay_ids)
 union all select 'payment_link',receipt_id,to_jsonb(x) from public.receipt_payment_links x where receipt_id=any(r)
 union all select 'allocation',id,to_jsonb(x) from public.payment_allocations x where payment_id=any(pay_ids)
 union all select 'refund',id,to_jsonb(x) from public.customer_refunds x where payment_id=any(pay_ids)
 ) q;
 v_media:=private.field_finance_media_plan(e,r,a);
 return jsonb_build_object('id',p_id,'kind',p_kind,'amount',v_row->'amount','status',v_row->>'status',
 'description',coalesce(v_row->>'item',v_row->>'source_note','收款'),
 'expenseIds',to_jsonb(e),'advanceIds',to_jsonb(a),'receiptIds',to_jsonb(r),
 'paymentIds',to_jsonb(pay_ids),
 'allocationCount',(select count(*) from public.payment_allocations where payment_id=any(pay_ids)),
 'refundCount',(select count(*) from public.customer_refunds where payment_id=any(pay_ids)),
 'related',v_related,'media',v_media);
end $function$;

-- private.field_finance_media_plan(p_expense_ids uuid[], p_receipt_ids uuid[], p_advance_ids uuid[])
-- Source MD5: 77ac6456ad8d8a9f6f5f5965b8496505
CREATE OR REPLACE FUNCTION private.field_finance_media_plan(p_expense_ids uuid[], p_receipt_ids uuid[], p_advance_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
 v_org uuid:=public.current_user_org_id();
 v_result jsonb;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then
  raise exception '無權查閱案件附件' using errcode='42501';
 end if;
 with
 site_expenses as (select id,receipt_photo_path from public.expense_reports where organization_id=v_org and id=any(p_expense_ids)),
 site_receipts as (select r.id,r.proof_photo_path from public.cash_receipt_reports r
   where r.organization_id=v_org and r.id=any(p_receipt_ids)),
 site_advances as (select a.id,a.receipt_photo_path from public.employee_advances a where a.organization_id=v_org
   and a.id=any(p_advance_ids)),
 site_submissions as (select d.id,d.profile_id,d.cash_submission_batch_id as batch_id,d.cash_submission_result,d.updated_at from public.line_flow_drafts d
   where d.organization_id=v_org and d.flow_type='purchase' and d.flow_status='completed'
   and ((d.cash_submission_result->>'kind'='expense' and exists(select 1 from site_expenses e where e.id::text=d.cash_submission_result->>'id'))
     or (d.cash_submission_result->>'kind'='receipt' and exists(select 1 from site_receipts r where r.id::text=d.cash_submission_result->>'id')))),
 site_batches as (select batch_id,profile_id from site_submissions where batch_id is not null),
 site_active_drafts as (select d.id,d.profile_id,d.draft_payload,d.flow_type,d.flow_status,d.updated_at from public.line_flow_drafts d where false),
 active_batches as (
  select distinct d.draft_payload->>'batchId' as batch_id,d.profile_id
  from site_active_drafts d where nullif(d.draft_payload->>'batchId','') is not null
 ),
 raw_paths as (
   select receipt_photo_path as path from site_expenses
   union all select proof_photo_path from site_receipts
   union all select receipt_photo_path from site_advances
   union all select p.storage_path from public.photo_uploads p join site_batches b on b.batch_id=p.batch_id and b.profile_id=p.uploaded_by where p.organization_id=v_org
   union all select p.storage_path from public.photo_uploads p join active_batches b on b.batch_id=p.batch_id::text and b.profile_id=p.uploaded_by where p.organization_id=v_org
 ),
 paths as (select distinct path from raw_paths where nullif(btrim(path),'') is not null),
 classified as (
   select x.path,
    exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=x.path) as catalog_present,
    coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'site_id',p.site_id,'uploaded_by',p.uploaded_by,'source',p.source,'batch_id',p.batch_id,'deletion_requested_at',p.deletion_requested_at,'deletion_requested_by',p.deletion_requested_by) order by p.id) from public.photo_uploads p where p.storage_path=x.path),'[]'::jsonb) as photo_refs,
    coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'organization_id',r.organization_id,'site_id',r.site_id) order by r.id)
      from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where p.storage_path=x.path),'[]'::jsonb) as report_refs,
    coalesce((select jsonb_agg(to_jsonb(o) order by o.id) from storage.objects o where o.bucket_id='site-photos' and o.name=x.path),'[]'::jsonb) as catalog_rows,
    not exists(select 1 from public.photo_uploads p where p.storage_path=x.path and p.organization_id=v_org) as missing_registration,
    exists(select 1 from public.photo_uploads p where p.storage_path=x.path and p.deletion_requested_at is not null) as deletion_in_progress,
    (split_part(x.path,'/',1) is distinct from v_org::text or split_part(x.path,'/',2)='' or split_part(x.path,'/',3)='' or x.path ~ '(^|/)(\.{1,2})(/|$)' or position(chr(92) in x.path)>0
     or exists(select 1 from public.photo_uploads p where p.storage_path=x.path and split_part(x.path,'/',2) is distinct from p.uploaded_by::text)) as invalid_org_prefix,
    (exists(select 1 from public.photo_uploads p where p.storage_path=x.path and (p.organization_id is distinct from v_org or p.site_id is not null))
     or (select count(*) from public.photo_uploads p where p.storage_path=x.path)>1
     or exists(select 1 from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where p.storage_path=x.path and true)
     or exists(select 1 from public.expense_reports e where e.receipt_photo_path=x.path and not exists(select 1 from site_expenses s where s.id=e.id))
     or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=x.path and not exists(select 1 from site_receipts s where s.id=r.id))
     or exists(select 1 from public.employee_advances a where a.receipt_photo_path=x.path and not exists(select 1 from site_advances s where s.id=a.id))
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.cash_submission_batch_id=p.batch_id and d.profile_id=p.uploaded_by and d.organization_id=p.organization_id
       where p.storage_path=x.path and d.cash_submission_result is not null
       and not exists(select 1 from site_batches b where b.batch_id=p.batch_id and b.profile_id=p.uploaded_by and p.organization_id=v_org))
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.organization_id=p.organization_id and d.profile_id=p.uploaded_by and d.cash_submission_batch_id=p.batch_id
       where p.storage_path=x.path and p.batch_id is not null and d.cash_submission_result is null)
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.draft_payload->>'batchId'=p.batch_id::text
       where p.storage_path=x.path and p.batch_id is not null and not exists(select 1 from site_active_drafts a where a.id=d.id))
    ) as shared_or_conflicting
   from paths x
 )
 select jsonb_build_object('submitted_line_batches',(select count(distinct batch_id) from site_batches),
  'submitted_drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from site_submissions d),'[]'::jsonb),
  'active_drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from site_active_drafts d),'[]'::jsonb),
  'paths',coalesce(jsonb_agg(jsonb_build_object('path',path,'catalog_present',catalog_present,
   'photo_refs',photo_refs,'report_refs',report_refs,'catalog_rows',catalog_rows,'missing_registration',missing_registration,
   'deletion_in_progress',deletion_in_progress,'invalid_org_prefix',invalid_org_prefix,
   'shared_or_conflicting',shared_or_conflicting,
   'disposition',case when shared_or_conflicting then 'preserve_shared'
     when invalid_org_prefix or missing_registration or deletion_in_progress then 'manual_review'
     when not catalog_present then 'catalog_missing' else 'eligible' end) order by path),'[]'::jsonb))
 into v_result from classified;
 return v_result;
end $function$;

-- private.guard_deleted_daily_wage()
-- Source MD5: 3c652296559eef4219eb11a258531e75
CREATE OR REPLACE FUNCTION private.guard_deleted_daily_wage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
begin
 if new.source='attendance_daily' and new.category='base' and new.attendance_date is not null then
  if not pg_try_advisory_xact_lock(hashtextextended(new.organization_id::text||':'||new.user_id::text||':'||new.period_year::text||':'||new.period_month::text,0)) then
   raise exception '此成員薪資結算處理中，請稍後再操作' using errcode='55P03';
  end if;
  if exists(select 1 from private.deleted_daily_wage_dates d where d.organization_id=new.organization_id and d.user_id=new.user_id and d.attendance_date=new.attendance_date)
  then raise exception '此日期日薪已由管理員刪除（deleted_daily_wage_dates_pkey）' using errcode='23505'; end if;
 end if;
 return new;
end $function$;

-- private.guard_line_draft_site_exists()
-- Source MD5: 1cae1bfbcde77ec0bb7e2084bf226f4b
CREATE OR REPLACE FUNCTION private.guard_line_draft_site_exists()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
begin
 if new.flow_type in ('purchase','photo_upload') and new.flow_status in ('collecting','awaiting_confirmation','processing','paused')
 and coalesce(new.draft_payload->>'misc','false')='false'
 and nullif(new.draft_payload->>'siteId','') is not null then
  if not exists(select 1 from public.sites s where s.id::text=new.draft_payload->>'siteId' and s.organization_id=new.organization_id) then
   raise exception '工地已刪除或無權存取，請重新選擇' using errcode='42501';
  end if;
 end if;
 return new;
end $function$;

-- private.guard_site_purge_reserved_photo()
-- Source MD5: 5afbe70550610ddeec238cb62bc06f5c
CREATE OR REPLACE FUNCTION private.guard_site_purge_reserved_photo()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
begin
 if exists(select 1 from private.site_purge_media_cleanup c where c.storage_path=new.storage_path) then
  raise exception '已刪除案件的附件路徑不可重新使用' using errcode='42501';
 end if;
 return new;
end $function$;

-- private.purge_site_field_only_atomic(p_site_id uuid, p_confirm_name text, p_expected_inventory jsonb)
-- Source MD5: 0ba8fb44fcf88e6a3aa797c318125ca0
CREATE OR REPLACE FUNCTION private.purge_site_field_only_atomic(p_site_id uuid, p_confirm_name text, p_expected_inventory jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
 v_org uuid:=public.current_user_org_id();
 v_actor uuid:=auth.uid();
 v_name text;
 v_actor_name text;
 v_current jsonb;
 v_media_plan jsonb;
 v_photo_ids uuid[];
 v_shared_photo_ids uuid[];
 v_submitted_draft_ids uuid[];
 v_active_draft_ids uuid[];
 v_cleanup_count integer;
 v_quote_ids uuid[];
 v_bill_ids uuid[];
 v_change_ids uuid[];
 v_expense_ids uuid[];
 v_receipt_ids uuid[];
 v_advance_ids uuid[];
 v_payment_ids uuid[];
 v_customer_advance_ids uuid[];
 v_attendance_ids uuid[];
 v_correction_ids uuid[];
 v_salary_ids uuid[];
 v_temp_ids uuid[];
 v_deleted_temp_ids uuid[];
 v_preserved_temp_ids uuid[];
 v_unsupported_paths text;
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false)
   or not coalesce(public.current_user_feature_enabled('site_delete'),false) then
  raise exception '無權永久刪除案件' using errcode='42501';
 end if;
 select name into v_actor_name from public.profiles where id=v_actor and organization_id=v_org and coalesce(account_status,'active')='active';
 if not found then raise exception '無權永久刪除案件' using errcode='42501'; end if;
 select name into v_name from public.sites where id=p_site_id and organization_id=v_org for update;
 if not found then raise exception '找不到工地或無權刪除' using errcode='42501'; end if;
 if p_confirm_name is distinct from v_name then raise exception '案件名稱確認不符'; end if;
 -- Non-FK href and draft JSON need a write barrier, not just a row lock.
 -- NOWAIT rejects concurrent writers instead of queuing this operation.
 -- LINE leases cover the full private-chat handler, including external
 -- Storage upload and compensating cleanup. The table barrier serializes
 -- lease claims/releases with the purge; committed live leases are rejected.
 -- Check every linked member in this organization, including events before
 -- they select a site. Never steal or expire a lease here.
 lock table public.line_event_leases in share row exclusive mode nowait;
 if exists(select 1 from public.line_event_leases l join public.profiles p on p.line_user_id=l.line_user_id
   where p.organization_id=v_org and l.expires_at>clock_timestamp())
 then raise exception '團隊 LINE 操作處理中，請完成後重新預覽' using errcode='55P03'; end if;
 lock table public.notices,public.line_flow_drafts,public.photo_uploads,public.construction_reports in share row exclusive mode nowait;
 -- Internal draft finance subset: conservative fail-fast barriers on known
 -- financial writers, including references not covered by a site FK.
 -- No public endpoint may execute this incomplete transaction.
 lock table public.quotations,public.quotation_items,public.quotation_versions,
  public.billing_milestones,public.billing_documents,public.billing_document_items,
  public.change_orders,public.change_order_items,public.customer_payments,
  public.payment_allocations,public.customer_advances,public.advance_applications,
  public.customer_credit_notes,public.customer_refunds,public.case_operating_costs,
  public.expense_reports,public.cash_receipt_reports,public.employee_advances,
  public.receipt_payment_links in share row exclusive mode nowait;
 lock table public.attendance,public.attendance_corrections,public.location_checkins,
  public.salary_entries,public.salary_entry_corrections,public.salary_statements,public.salary_payments in share row exclusive mode nowait;
 lock table public.temporary_locations in share row exclusive mode nowait;
 select coalesce(array_agg(id),array[]::uuid[]) into v_temp_ids from public.temporary_locations where merged_into_site_id=p_site_id;
 select coalesce(array_agg(id),array[]::uuid[]) into v_quote_ids from public.quotations where project_id=p_site_id;
 select coalesce(array_agg(id),array[]::uuid[]) into v_bill_ids from public.billing_documents where quotation_id=any(v_quote_ids);
 select coalesce(array_agg(id),array[]::uuid[]) into v_change_ids from public.change_orders where quotation_id=any(v_quote_ids);
 select coalesce(array_agg(id),array[]::uuid[]) into v_expense_ids from public.expense_reports where site_id=p_site_id;
 select coalesce(array_agg(id),array[]::uuid[]) into v_receipt_ids from public.cash_receipt_reports where site_id=p_site_id or quotation_id=any(v_quote_ids);
 select coalesce(array_agg(id),array[]::uuid[]) into v_advance_ids from public.employee_advances where site_id=p_site_id;
 select coalesce(array_agg(id),array[]::uuid[]) into v_payment_ids from public.customer_payments where quotation_id=any(v_quote_ids);
 select coalesce(array_agg(id),array[]::uuid[]) into v_customer_advance_ids from public.customer_advances where quotation_id=any(v_quote_ids);
 select coalesce(array_agg(id),array[]::uuid[]) into v_attendance_ids from public.attendance where site_id=p_site_id;
 select coalesce(array_agg(id),array[]::uuid[]) into v_correction_ids from public.attendance_corrections c where
  c.attendance_id=any(v_attendance_ids) or c.proposed_site_id=p_site_id or c.original_site_id=p_site_id or c.effective_site_id=p_site_id;
 -- Attendance and payroll are person-level records. Site is only a
 -- location tag; no attendance, correction or salary rows are deleted.
 select coalesce(array_agg(id),array[]::uuid[]) into v_salary_ids from public.salary_entries where site_id=p_site_id;

 perform 1 from public.site_members where site_id=p_site_id order by user_id for update;
 perform 1 from public.site_defects where site_id=p_site_id order by id for update;
 perform 1 from public.daily_logs where site_id=p_site_id order by id for update;
 perform 1 from public.daily_log_versions v join public.daily_logs l on l.id=v.daily_log_id where l.site_id=p_site_id order by v.id for update of v;
 perform 1 from public.construction_reports where site_id=p_site_id order by id for update;
 perform 1 from public.location_checkins where site_id=p_site_id order by id for update;
 -- Reject catalog edges the inventory cannot traverse for any target table.
 if exists(select 1 from pg_constraint c join pg_class cl on cl.oid=c.conrelid join pg_namespace n on n.oid=cl.relnamespace
  where c.contype='f' and c.confrelid in ('public.sites'::regclass,'public.site_members'::regclass,'public.site_defects'::regclass,
   'public.daily_logs'::regclass,'public.daily_log_versions'::regclass,'public.construction_reports'::regclass,'public.location_checkins'::regclass,
   'public.quotations'::regclass,'public.quotation_items'::regclass,'public.billing_milestones'::regclass,'public.billing_documents'::regclass,
   'public.billing_document_items'::regclass,'public.change_orders'::regclass,'public.change_order_items'::regclass,
   'public.expense_reports'::regclass,'public.cash_receipt_reports'::regclass,'public.employee_advances'::regclass)
  and (n.nspname<>'public' or cardinality(c.conkey)<>1 or cardinality(c.confkey)<>1))
 then raise exception '存在尚未支援的資料關聯，請人工核對'; end if;
 -- Unknown inbound finance FK edges cannot silently cascade beyond the reviewed graph.
 if exists(select 1 from pg_constraint c
  join pg_class pa on pa.oid=c.confrelid join pg_namespace pn on pn.oid=pa.relnamespace
  join pg_class ch on ch.oid=c.conrelid join pg_namespace cn on cn.oid=ch.relnamespace
  join pg_attribute ca on ca.attrelid=c.conrelid and ca.attnum=c.conkey[1]
  join pg_attribute pca on pca.attrelid=c.confrelid and pca.attnum=c.confkey[1]
  where c.contype='f' and pn.nspname='public' and pa.relname in ('quotations','quotation_items','quotation_versions','billing_milestones','billing_documents','change_orders','customer_payments','customer_advances','customer_credit_notes','customer_refunds','case_operating_costs','cash_receipt_reports','billing_document_items','payment_allocations','advance_applications','change_order_items','receipt_payment_links','expense_reports','employee_advances')
   and (cn.nspname<>'public' or cardinality(c.conkey)<>1 or cardinality(c.confkey)<>1 or pca.attname<>'id'
    or (pa.relname||':'||ch.relname||'.'||ca.attname) not in ('quotations:quotation_items.quotation_id','quotations:quotation_versions.quotation_id','quotations:billing_milestones.quotation_id','quotations:billing_documents.quotation_id','quotations:change_orders.quotation_id','quotations:customer_payments.quotation_id','quotations:customer_advances.quotation_id','quotations:customer_credit_notes.quotation_id','quotations:customer_refunds.quotation_id','quotations:case_operating_costs.quotation_id','quotations:cash_receipt_reports.quotation_id','billing_milestones:billing_documents.milestone_id','billing_documents:billing_document_items.billing_document_id','billing_documents:payment_allocations.billing_document_id','billing_documents:advance_applications.billing_document_id','billing_documents:customer_credit_notes.billing_document_id','change_orders:change_order_items.change_order_id','customer_payments:payment_allocations.payment_id','customer_payments:customer_refunds.payment_id','customer_payments:receipt_payment_links.payment_id','customer_advances:advance_applications.advance_id','cash_receipt_reports:receipt_payment_links.receipt_id','expense_reports:employee_advances.expense_report_id')))
 then raise exception '存在尚未支援的財務資料關聯，請人工核對'; end if;
 -- Validate every inbound edge to an attendance/salary row, including
 -- nonstandard installations, before any cascade can run.
 if exists(select 1 from pg_constraint c
  join pg_class p on p.oid=c.confrelid join pg_namespace pn on pn.oid=p.relnamespace
  join pg_class ch on ch.oid=c.conrelid join pg_namespace cn on cn.oid=ch.relnamespace
  join pg_attribute ca on ca.attrelid=c.conrelid and ca.attnum=c.conkey[1]
  join pg_attribute pa on pa.attrelid=c.confrelid and pa.attnum=c.confkey[1]
  where c.contype='f' and pn.nspname='public' and p.relname in ('attendance','attendance_corrections','salary_entries','salary_entry_corrections','salary_statements')
   and (cn.nspname<>'public' or cardinality(c.conkey)<>1 or cardinality(c.confkey)<>1 or pa.attname<>'id'
    or (p.relname||':'||ch.relname||'.'||ca.attname) not in ('attendance:attendance_corrections.attendance_id','attendance:location_checkins.attendance_id','salary_entries:salary_entry_corrections.salary_entry_id')))
 then raise exception '存在尚未支援的出勤薪資關聯，請人工核對'; end if;
 -- Restrict unknown dependencies of the active temporary location module.
 if exists(select 1 from pg_constraint c
  join pg_class ch on ch.oid=c.conrelid join pg_namespace cn on cn.oid=ch.relnamespace
  join pg_attribute ca on ca.attrelid=c.conrelid and ca.attnum=c.conkey[1]
  join pg_attribute pa on pa.attrelid=c.confrelid and pa.attnum=c.confkey[1]
  where c.contype='f' and c.confrelid='public.temporary_locations'::regclass
   and (cn.nspname<>'public' or cardinality(c.conkey)<>1 or cardinality(c.confkey)<>1 or pa.attname<>'id'
    or (ch.relname||'.'||ca.attname) not in ('expense_reports.temporary_location_id','cash_receipt_reports.temporary_location_id','employee_advances.temporary_location_id')))
 then raise exception '存在尚未支援的暫存地點關聯，請人工核對'; end if;
 v_current:=public.get_site_purge_inventory(p_site_id);
 if p_expected_inventory is null or p_expected_inventory is distinct from v_current then raise exception '案件關聯已變更，請重新預覽'; end if;
 v_media_plan:=private.site_purge_media_plan(p_site_id);
 if md5(v_media_plan::text) is distinct from v_current->'known_attachment_inventory'->>'scope_fingerprint' then
  raise exception '案件關聯已變更，請重新預覽'; end if;
 -- Allow only one known metadata/catalog identity per path. Shared
 -- financial evidence stays registered and must never enter cleanup.
 -- Ambiguous batches and cross-organization references fail closed.
 if exists(select 1 from jsonb_array_elements(v_media_plan->'paths') x
  where x->>'disposition' not in ('eligible','preserve_shared')
   or (x->>'invalid_org_prefix')::boolean or (x->>'deletion_in_progress')::boolean
   or (x->>'missing_registration')::boolean or jsonb_array_length(x->'photo_refs')<>1
   or jsonb_array_length(x->'catalog_rows')<>1)
 then raise exception '案件附件含待確認關聯，未執行任何刪除'; end if;
 select coalesce(array_agg((x->>'id')::uuid),array[]::uuid[]) into v_submitted_draft_ids
 from jsonb_array_elements(v_media_plan->'submitted_drafts') x;
 select coalesce(array_agg((x->>'id')::uuid),array[]::uuid[]) into v_active_draft_ids
 from jsonb_array_elements(v_media_plan->'active_drafts') x;
 select coalesce(array_agg((r->>'id')::uuid),array[]::uuid[]) into v_photo_ids
 from jsonb_array_elements(v_media_plan->'paths') x cross join lateral jsonb_array_elements(x->'photo_refs') r
 where x->>'disposition'='eligible';
 select coalesce(array_agg((r->>'id')::uuid),array[]::uuid[]) into v_shared_photo_ids
 from jsonb_array_elements(v_media_plan->'paths') x cross join lateral jsonb_array_elements(x->'photo_refs') r
 where x->>'disposition'='preserve_shared';
 if exists(select 1 from public.photo_uploads p where p.site_id=p_site_id and not p.id=any(v_photo_ids||v_shared_photo_ids))
 or exists(select 1 from public.construction_reports r where r.site_id=p_site_id and r.photo_upload_id is not null and not r.photo_upload_id=any(v_photo_ids||v_shared_photo_ids))
 or exists(select 1 from public.photo_uploads p where p.id=any(v_photo_ids||v_shared_photo_ids) and p.organization_id is distinct from v_org)
 or exists(select 1 from public.photo_uploads p where p.id=any(v_photo_ids) and p.batch_id is not null and not exists(
   select 1 from public.line_flow_drafts d where d.id=any(v_submitted_draft_ids) and d.cash_submission_batch_id=p.batch_id
   and d.profile_id=p.uploaded_by and d.organization_id=p.organization_id and p.source='line' and p.status='linked')
  and not exists(select 1 from public.line_flow_drafts d where d.id=any(v_active_draft_ids)
   and d.draft_payload->>'batchId'=p.batch_id::text and d.profile_id=p.uploaded_by and d.organization_id=p.organization_id
   and p.source='line' and p.status='pending'))
 or exists(select 1 from public.photo_uploads p where p.id=any(v_shared_photo_ids) and p.batch_id is not null)
 -- Shared construction media may be re-anchored only to exactly one
 -- verified surviving report site; do not widen access to the whole org.
 -- Financial media retains the uploader/manager ACL and no site anchor.
 or exists(select 1 from public.photo_uploads p where p.id=any(v_shared_photo_ids) and p.site_id=p_site_id and (
    (public.photo_path_is_finance(p.storage_path) and exists(select 1 from public.construction_reports r where r.photo_upload_id=p.id and r.site_id is distinct from p_site_id))
    or (not public.photo_path_is_finance(p.storage_path) and (
      (select count(distinct r.site_id) from public.construction_reports r where r.photo_upload_id=p.id and r.site_id<>p_site_id)<>1
      or exists(select 1 from public.construction_reports r left join public.sites s on s.id=r.site_id
       where r.photo_upload_id=p.id and r.site_id is distinct from p_site_id
        and (r.organization_id is distinct from v_org or s.organization_id is distinct from v_org))))))
 or exists(select 1 from public.photo_uploads p where p.id=any(v_shared_photo_ids) and (
   exists(select 1 from public.expense_reports e where e.receipt_photo_path=p.storage_path and e.organization_id is distinct from v_org)
   or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=p.storage_path and r.organization_id is distinct from v_org)
   or exists(select 1 from public.employee_advances e where e.receipt_photo_path=p.storage_path and e.organization_id is distinct from v_org)
   or exists(select 1 from public.construction_reports r where r.photo_upload_id=p.id and r.organization_id is distinct from v_org)))
 -- Every member of a submitted batch must be accounted for, without
 -- permitting a legacy reused batch ID or an unregistered primary receipt.
 -- The active draft's exact batch and every explicitly listed receipt
 -- must resolve to a reserved exclusive photo. Reject malformed/ambiguous IDs.
 or exists(select 1 from public.line_flow_drafts d where d.id=any(v_active_draft_ids) and
  (d.organization_id is distinct from v_org
   or (nullif(d.draft_payload->>'batchId','') is not null and d.draft_payload->>'batchId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
   or (d.draft_payload ? 'receiptPaths' and jsonb_typeof(d.draft_payload->'receiptPaths')<>'array')
   or exists(select 1 from public.line_flow_drafts other where other.id<>d.id and nullif(d.draft_payload->>'batchId','') is not null
     and (other.draft_payload->>'batchId'=d.draft_payload->>'batchId' or other.cash_submission_batch_id::text=d.draft_payload->>'batchId'))
   or exists(select 1 from public.photo_uploads p where p.batch_id::text=d.draft_payload->>'batchId'
     and (p.organization_id is distinct from v_org or p.uploaded_by is distinct from d.profile_id or not p.id=any(v_photo_ids)))
   or exists(select 1 from jsonb_array_elements_text(case when jsonb_typeof(d.draft_payload->'receiptPaths')='array' then d.draft_payload->'receiptPaths' else '[]'::jsonb end) path
     where not exists(select 1 from public.photo_uploads p where p.id=any(v_photo_ids) and p.storage_path=path and p.batch_id::text=d.draft_payload->>'batchId' and p.uploaded_by=d.profile_id))
   or (nullif(d.draft_payload->>'receiptPhotoPath','') is not null and not exists(select 1 from public.photo_uploads p where p.id=any(v_photo_ids)
     and p.storage_path=d.draft_payload->>'receiptPhotoPath' and p.batch_id::text=d.draft_payload->>'batchId' and p.uploaded_by=d.profile_id))))
 or exists(select 1 from public.line_flow_drafts d join public.photo_uploads p on p.batch_id=d.cash_submission_batch_id
   where d.id=any(v_submitted_draft_ids) and
    (p.organization_id is distinct from v_org or p.uploaded_by is distinct from d.profile_id or not p.id=any(v_photo_ids)))
 or exists(select 1 from pg_constraint c where c.contype='f' and c.confrelid='public.photo_uploads'::regclass
  and not (c.conrelid='public.construction_reports'::regclass and cardinality(c.conkey)=1 and cardinality(c.confkey)=1
   and c.conkey[1]=(select attnum from pg_attribute where attrelid=c.conrelid and attname='photo_upload_id' and not attisdropped)
   and c.confkey[1]=(select attnum from pg_attribute where attrelid=c.confrelid and attname='id' and not attisdropped)))
 then raise exception '案件附件含尚未支援的關聯，未執行任何刪除'; end if;
 -- Owner policy: no extra statutory-retention workflow in this personal tool.
 -- Status alone is not a deletion veto. Still reject shared/ambiguous links.
 if exists(select 1 from public.temporary_locations z where z.id=any(v_temp_ids) and z.organization_id is distinct from v_org)
 then raise exception '案件暫存地點組織不一致，請人工核對'; end if;
 if exists(select 1 from public.employee_advances a where
   (a.expense_report_id=any(v_expense_ids) and not a.id=any(v_advance_ids))
   or (a.id=any(v_advance_ids) and a.expense_report_id is not null and not a.expense_report_id=any(v_expense_ids)))
 or exists(select 1 from public.cash_receipt_reports where id=any(v_receipt_ids) and
   ((site_id is not null and site_id<>p_site_id) or (quotation_id is not null and not quotation_id=any(v_quote_ids))))
 or exists(select 1 from public.receipt_payment_links l where
   (l.receipt_id=any(v_receipt_ids)) is distinct from (l.payment_id=any(v_payment_ids)))
 or exists(select 1 from public.billing_documents b join public.billing_milestones s on s.id=b.milestone_id
   where (b.id=any(v_bill_ids)) is distinct from (s.quotation_id=any(v_quote_ids)))
 or (v_current->>'cross_site_finance_links')::bigint>0
 then raise exception '案件有待確認保留或共用帳務，未執行任何刪除'; end if;
 -- Preserve every person's attendance, daily wage and corrections. Only
 -- same-org site tags are cleared; no allocation/recalculation is required.
 if exists(select 1 from public.attendance_corrections c where c.id=any(v_correction_ids) and c.organization_id is distinct from v_org)
 or exists(select 1 from public.attendance a where a.id=any(v_attendance_ids) and a.organization_id is distinct from v_org)
 or exists(select 1 from public.salary_entries e where e.id=any(v_salary_ids) and e.organization_id is distinct from v_org)
 then raise exception '案件出勤或薪資關聯組織不一致，請人工核對' using errcode='42501'; end if;
 select string_agg(x->>'path',', ' order by x->>'path') into v_unsupported_paths from jsonb_array_elements(v_current->'fk_paths') x
   where (x->>'count')::bigint>0 and x->>'path' not in (
    'quotations.project_id',
    'quotations.project_id -> quotation_items.quotation_id',
    'quotations.project_id -> quotation_versions.quotation_id',
    'quotations.project_id -> billing_milestones.quotation_id',
    'quotations.project_id -> billing_milestones.quotation_id -> billing_documents.milestone_id',
    'quotations.project_id -> billing_milestones.quotation_id -> billing_documents.milestone_id -> billing_document_items.billing_document_id',
    'quotations.project_id -> billing_milestones.quotation_id -> billing_documents.milestone_id -> payment_allocations.billing_document_id',
    'quotations.project_id -> billing_milestones.quotation_id -> billing_documents.milestone_id -> advance_applications.billing_document_id',
    'quotations.project_id -> billing_milestones.quotation_id -> billing_documents.milestone_id -> customer_credit_notes.billing_document_id',
    'quotations.project_id -> billing_documents.quotation_id',
    'quotations.project_id -> billing_documents.quotation_id -> billing_document_items.billing_document_id',
    'quotations.project_id -> billing_documents.quotation_id -> payment_allocations.billing_document_id',
    'quotations.project_id -> billing_documents.quotation_id -> advance_applications.billing_document_id',
    'quotations.project_id -> billing_documents.quotation_id -> customer_credit_notes.billing_document_id',
    'quotations.project_id -> change_orders.quotation_id',
    'quotations.project_id -> change_orders.quotation_id -> change_order_items.change_order_id',
    'quotations.project_id -> customer_payments.quotation_id',
    'quotations.project_id -> customer_payments.quotation_id -> payment_allocations.payment_id',
    'quotations.project_id -> customer_payments.quotation_id -> customer_refunds.payment_id',
    'quotations.project_id -> customer_payments.quotation_id -> receipt_payment_links.payment_id',
    'quotations.project_id -> customer_advances.quotation_id',
    'quotations.project_id -> customer_advances.quotation_id -> advance_applications.advance_id',
    'quotations.project_id -> customer_credit_notes.quotation_id',
    'quotations.project_id -> customer_refunds.quotation_id',
    'quotations.project_id -> case_operating_costs.quotation_id',
    'quotations.project_id -> cash_receipt_reports.quotation_id',
    'quotations.project_id -> cash_receipt_reports.quotation_id -> receipt_payment_links.receipt_id',
    'expense_reports.site_id',
    'expense_reports.site_id -> employee_advances.expense_report_id',
    'cash_receipt_reports.site_id',
    'cash_receipt_reports.site_id -> receipt_payment_links.receipt_id',
    'employee_advances.site_id',
    'site_members.site_id',
    'site_defects.site_id',
    'daily_logs.site_id',
    'daily_logs.site_id -> daily_log_versions.daily_log_id',
    'construction_reports.site_id',
    'location_checkins.site_id',
    'attendance.site_id',
    'attendance.site_id -> attendance_corrections.attendance_id',
    'attendance.site_id -> location_checkins.attendance_id',
    'attendance_corrections.proposed_site_id',
    'salary_entries.site_id',
    'salary_entries.site_id -> salary_entry_corrections.salary_entry_id',
    'temporary_locations.merged_into_site_id',
    'temporary_locations.merged_into_site_id -> expense_reports.temporary_location_id',
    'temporary_locations.merged_into_site_id -> cash_receipt_reports.temporary_location_id',
    'temporary_locations.merged_into_site_id -> employee_advances.temporary_location_id',
    'temporary_locations.merged_into_site_id -> expense_reports.temporary_location_id -> employee_advances.expense_report_id',
    'temporary_locations.merged_into_site_id -> cash_receipt_reports.temporary_location_id -> receipt_payment_links.receipt_id',
    'photo_uploads.site_id','photo_uploads.site_id -> construction_reports.photo_upload_id');
 if v_unsupported_paths is not null
  or exists(select 1 from public.line_flow_drafts d where d.organization_id=v_org and d.draft_payload->>'siteId'=p_site_id::text and not d.id=any(v_active_draft_ids))
  or (v_current->>'other_site_href_notices')::bigint>0
 then raise exception '案件含尚未整合的關聯，未執行任何刪除' using detail=coalesce(v_unsupported_paths,'LINE 草稿或通知關聯待確認'); end if;
 -- Commit the exact cleanup receipt with the business transaction. No
 -- Storage API is called inside SQL and no file is removed before commit.
 insert into private.site_purge_media_cleanup(site_id,site_name,organization_id,actor_id,storage_path,object_id,object_version)
 select p_site_id,v_name,v_org,v_actor,x->>'path',(x->'catalog_rows'->0->>'id')::uuid,x->'catalog_rows'->0->>'version'
 from jsonb_array_elements(v_media_plan->'paths') x where x->>'disposition'='eligible';
 get diagnostics v_cleanup_count=row_count;
 -- Exact protected-row authorization exists only inside this transaction.
 insert into private.site_finance_purge_context(transaction_id,actor_id,organization_id,site_id,relation_name,row_id)
 select txid_current(),v_actor,v_org,p_site_id,x.relation_name,x.id from (
  select 'quotation_items' as relation_name,id from public.quotation_items where organization_id=v_org and quotation_id=any(v_quote_ids)
  union all select 'quotation_versions',id from public.quotation_versions where organization_id=v_org and quotation_id=any(v_quote_ids)
  union all select 'billing_documents',id from public.billing_documents where organization_id=v_org and id=any(v_bill_ids)
  union all select 'billing_document_items',id from public.billing_document_items where organization_id=v_org and billing_document_id=any(v_bill_ids)
  union all select 'change_order_items',id from public.change_order_items where organization_id=v_org and change_order_id=any(v_change_ids)
 ) x;
 -- Explicit children-first order; both endpoints of links must be in scope.
 delete from public.receipt_payment_links where organization_id=v_org and receipt_id=any(v_receipt_ids) and payment_id=any(v_payment_ids);
 delete from public.payment_allocations where organization_id=v_org and payment_id=any(v_payment_ids) and billing_document_id=any(v_bill_ids);
 delete from public.advance_applications where organization_id=v_org and advance_id=any(v_customer_advance_ids) and billing_document_id=any(v_bill_ids);
 delete from public.customer_refunds where organization_id=v_org and quotation_id=any(v_quote_ids) and payment_id=any(v_payment_ids);
 delete from public.customer_credit_notes where organization_id=v_org and quotation_id=any(v_quote_ids) and (billing_document_id is null or billing_document_id=any(v_bill_ids));
 delete from public.customer_payments where organization_id=v_org and id=any(v_payment_ids);
 delete from public.customer_advances where organization_id=v_org and id=any(v_customer_advance_ids);
 delete from public.case_operating_costs where organization_id=v_org and quotation_id=any(v_quote_ids);
 delete from public.billing_document_items where organization_id=v_org and billing_document_id=any(v_bill_ids);
 delete from public.billing_documents where organization_id=v_org and id=any(v_bill_ids);
 delete from public.billing_milestones where organization_id=v_org and quotation_id=any(v_quote_ids);
 delete from public.change_order_items where organization_id=v_org and change_order_id=any(v_change_ids);
 delete from public.change_orders where organization_id=v_org and id=any(v_change_ids);
 delete from public.quotation_versions where organization_id=v_org and quotation_id=any(v_quote_ids);
 delete from public.quotation_items where organization_id=v_org and quotation_id=any(v_quote_ids);
 delete from public.cash_receipt_reports where organization_id=v_org and id=any(v_receipt_ids);
 delete from public.employee_advances where organization_id=v_org and id=any(v_advance_ids);
 delete from public.expense_reports where organization_id=v_org and id=any(v_expense_ids);
 delete from public.quotations where organization_id=v_org and id=any(v_quote_ids);
 -- Merged temporary locations are inactive aliases. Delete unreferenced
 -- aliases; preserve any remaining shared financial references and never
 -- reactivate the name or silently redirect the surviving records.
 select coalesce(array_agg(z.id),array[]::uuid[]) into v_deleted_temp_ids
 from public.temporary_locations z where z.id=any(v_temp_ids) and z.organization_id=v_org
 and not exists(select 1 from public.expense_reports e where e.temporary_location_id=z.id)
 and not exists(select 1 from public.cash_receipt_reports e where e.temporary_location_id=z.id)
 and not exists(select 1 from public.employee_advances e where e.temporary_location_id=z.id);
 select coalesce(array_agg(id),array[]::uuid[]) into v_preserved_temp_ids from unnest(v_temp_ids) ids(id) where not id=any(v_deleted_temp_ids);
 delete from public.temporary_locations where organization_id=v_org and id=any(v_deleted_temp_ids);
 update public.temporary_locations set merged_into_site_id=null,is_active=false,updated_at=now()
 where organization_id=v_org and id=any(v_preserved_temp_ids);
 delete from private.site_finance_purge_context where transaction_id=txid_current() and actor_id=v_actor and site_id=p_site_id;
 -- Preserve original amounts, times, statuses, corrections, statement
 -- versions and actual payments. Only unlink the deleted site ID.
 update public.salary_entries set site_id=null
 where organization_id=v_org and id=any(v_salary_ids);
 update public.attendance_corrections c set
  proposed_site_id=case when c.proposed_site_id=p_site_id then null else c.proposed_site_id end,
  original_site_id=case when c.original_site_id=p_site_id then null else c.original_site_id end,
  effective_site_id=case when c.effective_site_id=p_site_id then null else c.effective_site_id end
 where c.organization_id=v_org and c.id=any(v_correction_ids)
 and (c.proposed_site_id=p_site_id or c.original_site_id=p_site_id or c.effective_site_id=p_site_id);
 -- Keep location history linked to a person's attendance; where the site
 -- was the only place information retain its actual name as a text label.
 update public.location_checkins set site_id=null,label=case when
  (latitude is not null and longitude is not null) or nullif(trim(address),'') is not null or nullif(trim(label),'') is not null
  then label else v_name end
 where organization_id=v_org and site_id=p_site_id and attendance_id is not null;
 update public.attendance set site_id=null where organization_id=v_org and id=any(v_attendance_ids);
 -- Keep shared attendance, user accounts and company settings intact.
 delete from public.notices where organization_id=v_org and href='/sites/'||p_site_id::text;
 delete from public.location_checkins where organization_id=v_org and site_id=p_site_id;
 delete from public.construction_reports where organization_id=v_org and site_id=p_site_id;
 delete from public.photo_uploads where organization_id=v_org and id=any(v_photo_ids);
 -- Reports for the deleted site are already gone. Re-anchor the exact
 -- surviving construction photo without modifying its owner or path.
 update public.photo_uploads p set site_id=(
   select distinct r.site_id from public.construction_reports r where r.photo_upload_id=p.id
 ) where p.organization_id=v_org and p.id=any(v_shared_photo_ids) and p.site_id=p_site_id
 and exists(select 1 from public.construction_reports r where r.photo_upload_id=p.id);
 update public.photo_uploads set site_id=null where organization_id=v_org and id=any(v_shared_photo_ids) and site_id=p_site_id;
 delete from public.line_flow_drafts where organization_id=v_org and id=any(v_submitted_draft_ids||v_active_draft_ids);
 delete from public.daily_log_versions v using public.daily_logs l where v.daily_log_id=l.id and l.organization_id=v_org and l.site_id=p_site_id and v.organization_id=v_org;
 delete from public.daily_logs where organization_id=v_org and site_id=p_site_id;
 delete from public.site_defects where organization_id=v_org and site_id=p_site_id;
 delete from public.site_members where organization_id=v_org and site_id=p_site_id;
 delete from public.sites where organization_id=v_org and id=p_site_id;
 if not found then raise exception '案件未確認刪除'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 values(v_org,'site.delete',v_actor,v_actor_name,'site',p_site_id::text,
 (v_current||jsonb_build_object('deleted_merged_location_ids',v_deleted_temp_ids,'preserved_merged_location_ids',v_preserved_temp_ids,'deleted_quote_ids',v_quote_ids,'deleted_billing_ids',v_bill_ids,'deleted_change_order_ids',v_change_ids,
 'deleted_expense_ids',v_expense_ids,'deleted_receipt_ids',v_receipt_ids,'deleted_advance_ids',v_advance_ids,'deleted_payment_ids',v_payment_ids,'deleted_customer_advance_ids',v_customer_advance_ids,'unlinked_attendance_ids',v_attendance_ids,'preserved_attendance_correction_ids',v_correction_ids,'unlinked_salary_entry_ids',v_salary_ids,'deleted_photo_ids',v_photo_ids,'preserved_shared_photo_ids',v_shared_photo_ids,'deleted_submitted_line_draft_ids',v_submitted_draft_ids,'deleted_active_line_draft_ids',v_active_draft_ids,'storage_cleanup_pending',v_cleanup_count))::text,'ok');
 return p_site_id;
end $function$;

-- private.quote_delete_scope(p_id uuid)
-- Source MD5: 9c6ae0dc2dea150eb3371cba07cc35db
CREATE OR REPLACE FUNCTION private.quote_delete_scope(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare org uuid:=public.current_user_org_id(); q public.quotations%rowtype; bills uuid[]; milestones uuid[]; changes uuid[]; payments uuid[]; advances uuid[]; related jsonb; receipts uuid[];
begin
 if auth.uid() is null or org is null or not coalesce(public.current_user_is_boss_like(),false) or not coalesce(public.current_user_feature_enabled('quotes'),false) then raise exception '無權永久刪除報價' using errcode='42501'; end if;
 select * into q from public.quotations where id=p_id and organization_id=org;
 if not found then raise exception '找不到報價' using errcode='42501'; end if;
 if not exists(select 1 from public.sites where id=q.project_id and organization_id=org) then raise exception '報價案件關聯不一致'; end if;
 select coalesce(array_agg(id order by id),array[]::uuid[]) into bills from public.billing_documents where quotation_id=p_id;
 select coalesce(array_agg(id order by id),array[]::uuid[]) into milestones from public.billing_milestones where quotation_id=p_id;
 select coalesce(array_agg(id order by id),array[]::uuid[]) into changes from public.change_orders where quotation_id=p_id;
 select coalesce(array_agg(id order by id),array[]::uuid[]) into payments from public.customer_payments where quotation_id=p_id;
 select coalesce(array_agg(id order by id),array[]::uuid[]) into advances from public.customer_advances where quotation_id=p_id;
 select coalesce(array_agg(id order by id),array[]::uuid[]) into receipts from public.cash_receipt_reports where quotation_id=p_id;
 if exists(select 1 from public.billing_documents where (id=any(bills) and (organization_id is distinct from org or not coalesce(milestone_id=any(milestones),false))) or (milestone_id=any(milestones) and not id=any(bills)))
 or exists(select 1 from public.payment_allocations where (payment_id=any(payments) or billing_document_id=any(bills)) and (organization_id is distinct from org or not (payment_id=any(payments) and billing_document_id=any(bills))))
 or exists(select 1 from public.advance_applications where (advance_id=any(advances) or billing_document_id=any(bills)) and (organization_id is distinct from org or not (advance_id=any(advances) and billing_document_id=any(bills))))
 or exists(select 1 from public.receipt_payment_links where (receipt_id=any(receipts) or payment_id=any(payments)) and (organization_id is distinct from org or not (receipt_id=any(receipts) and payment_id=any(payments))))
 or exists(select 1 from public.customer_refunds where (quotation_id=p_id or payment_id=any(payments)) and (organization_id is distinct from org or quotation_id is distinct from p_id or (payment_id is not null and not payment_id=any(payments))))
 or exists(select 1 from public.customer_credit_notes where (quotation_id=p_id or billing_document_id=any(bills)) and (organization_id is distinct from org or quotation_id is distinct from p_id or (billing_document_id is not null and not billing_document_id=any(bills))))
 then raise exception '存在跨報價帳務關聯，未執行刪除'; end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.kind,x.id),'[]'::jsonb) into related from (
 select 'item' kind,id,organization_id,to_jsonb(t) payload from public.quotation_items t where quotation_id=p_id
 union all select 'version',id,organization_id,to_jsonb(t) from public.quotation_versions t where quotation_id=p_id
 union all select 'milestone',id,organization_id,to_jsonb(t) from public.billing_milestones t where id=any(milestones)
 union all select 'bill',id,organization_id,to_jsonb(t) from public.billing_documents t where id=any(bills)
 union all select 'bill_item',id,organization_id,to_jsonb(t) from public.billing_document_items t where billing_document_id=any(bills)
 union all select 'change',id,organization_id,to_jsonb(t) from public.change_orders t where id=any(changes)
 union all select 'change_item',id,organization_id,to_jsonb(t) from public.change_order_items t where change_order_id=any(changes)
 union all select 'payment',id,organization_id,to_jsonb(t) from public.customer_payments t where id=any(payments)
 union all select 'allocation',id,organization_id,to_jsonb(t) from public.payment_allocations t where payment_id=any(payments)
 union all select 'advance',id,organization_id,to_jsonb(t) from public.customer_advances t where id=any(advances)
 union all select 'application',id,organization_id,to_jsonb(t) from public.advance_applications t where advance_id=any(advances)
 union all select 'credit',id,organization_id,to_jsonb(t) from public.customer_credit_notes t where quotation_id=p_id
 union all select 'refund',id,organization_id,to_jsonb(t) from public.customer_refunds t where quotation_id=p_id
 union all select 'cost',id,organization_id,to_jsonb(t) from public.case_operating_costs t where quotation_id=p_id
 union all select 'receipt',id,organization_id,to_jsonb(t) from public.cash_receipt_reports t where id=any(receipts)
 union all select 'link',receipt_id,organization_id,to_jsonb(t) from public.receipt_payment_links t where receipt_id=any(receipts)
 ) x;
 if exists(select 1 from jsonb_array_elements(related) x where (x->>'organization_id')::uuid is distinct from org) then raise exception '報價組織關聯不一致'; end if;
 return jsonb_build_object('id',p_id,'siteId',q.project_id,'description',q.title,'status',q.workflow_status,
 'billIds',to_jsonb(bills),'milestoneIds',to_jsonb(milestones),'changeIds',to_jsonb(changes),'paymentIds',to_jsonb(payments),'advanceIds',to_jsonb(advances),'receiptIds',to_jsonb(receipts),
 'versionCount',(select count(*) from public.quotation_versions where quotation_id=p_id),
 'record',to_jsonb(q),'related',related);
end $function$;

-- private.receipt_payment_void_active(p_receipt uuid, p_payment uuid)
-- Source MD5: 20386cc044d89148061e714a9b0dca65
CREATE OR REPLACE FUNCTION private.receipt_payment_void_active(p_receipt uuid, p_payment uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
 select exists(select 1 from private.receipt_payment_void_context
   where transaction_id=txid_current() and receipt_id=p_receipt
     and payment_id=p_payment and actor_id=auth.uid())
$function$;

-- private.require_new_quote_site()
-- Source MD5: 0823263f4587145c9a57a552bc19270d
CREATE OR REPLACE FUNCTION private.require_new_quote_site()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
begin
 if tg_op='INSERT' and new.project_id is null and new.deleted_at is null then
  raise exception '建立報價必須選擇工程案件';
 end if;
 if new.project_id is not null and not exists(select 1 from public.sites s where s.id=new.project_id and s.organization_id=new.organization_id) then
  raise exception '報價與工地組織不一致' using errcode='42501';
 end if;
 return new;
end $function$;

-- private.site_finance_purge_allowed(p_relation text, p_id uuid, p_org uuid)
-- Source MD5: d9dc6cbf4eba73135336b735f2e645c4
CREATE OR REPLACE FUNCTION private.site_finance_purge_allowed(p_relation text, p_id uuid, p_org uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 select exists(select 1 from private.site_finance_purge_context c join public.sites s on s.id=c.site_id and s.organization_id=c.organization_id
 where c.transaction_id=txid_current() and c.actor_id=auth.uid() and c.organization_id=p_org
 and c.organization_id=public.current_user_org_id() and public.current_user_is_boss_like()
 and c.relation_name=p_relation and c.row_id=p_id)
$function$;

-- private.site_purge_active(p_site uuid)
-- Source MD5: b6a5cfc8246a2df5af03cb9d9a35f329
CREATE OR REPLACE FUNCTION private.site_purge_active(p_site uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
  select exists (
    select 1 from private.site_purge_context
    where transaction_id=txid_current() and site_id=p_site and actor_id=auth.uid()
  )
$function$;

-- private.site_purge_media_plan(p_site_id uuid)
-- Source MD5: ec36e9e079852168696b01dec8b66480
CREATE OR REPLACE FUNCTION private.site_purge_media_plan(p_site_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
 v_org uuid:=public.current_user_org_id();
 v_result jsonb;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false)
 or not exists(select 1 from public.sites where id=p_site_id and organization_id=v_org) then
  raise exception '無權查閱案件附件' using errcode='42501';
 end if;
 with
 site_expenses as (select id,receipt_photo_path from public.expense_reports where organization_id=v_org and site_id=p_site_id),
 site_receipts as (select r.id,r.proof_photo_path from public.cash_receipt_reports r
   where r.organization_id=v_org and (r.site_id=p_site_id or exists(select 1 from public.quotations q where q.id=r.quotation_id and q.organization_id=v_org and q.project_id=p_site_id))),
 site_advances as (select a.id,a.receipt_photo_path from public.employee_advances a where a.organization_id=v_org
   and (a.site_id=p_site_id or exists(select 1 from site_expenses e where e.id=a.expense_report_id))),
 site_submissions as (select d.id,d.profile_id,d.cash_submission_batch_id as batch_id,d.cash_submission_result,d.updated_at from public.line_flow_drafts d
   where d.organization_id=v_org and d.flow_type='purchase' and d.flow_status='completed'
   and ((d.cash_submission_result->>'kind'='expense' and exists(select 1 from site_expenses e where e.id::text=d.cash_submission_result->>'id'))
     or (d.cash_submission_result->>'kind'='receipt' and exists(select 1 from site_receipts r where r.id::text=d.cash_submission_result->>'id')))),
 site_batches as (select batch_id,profile_id from site_submissions where batch_id is not null),
 site_active_drafts as (
  select d.id,d.profile_id,d.draft_payload,d.flow_type,d.flow_status,d.updated_at
  from public.line_flow_drafts d where d.organization_id=v_org
  and d.draft_payload->>'siteId'=p_site_id::text and d.cash_submission_result is null
  and d.cash_submission_batch_id is null and d.flow_type in ('purchase','photo_upload')
  and d.flow_status in ('collecting','awaiting_confirmation','paused')
  and coalesce(d.draft_payload->>'misc','false')='false'
 ),
 active_batches as (
  select distinct d.draft_payload->>'batchId' as batch_id,d.profile_id
  from site_active_drafts d where nullif(d.draft_payload->>'batchId','') is not null
 ),
 raw_paths as (
   select storage_path as path from public.photo_uploads where organization_id=v_org and site_id=p_site_id
   union all select p.storage_path from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where r.organization_id=v_org and r.site_id=p_site_id
   union all select receipt_photo_path from site_expenses
   union all select proof_photo_path from site_receipts
   union all select receipt_photo_path from site_advances
   union all select p.storage_path from public.photo_uploads p join site_batches b on b.batch_id=p.batch_id and b.profile_id=p.uploaded_by where p.organization_id=v_org
   union all select p.storage_path from public.photo_uploads p join active_batches b on b.batch_id=p.batch_id::text and b.profile_id=p.uploaded_by where p.organization_id=v_org
 ),
 paths as (select distinct path from raw_paths where nullif(btrim(path),'') is not null),
 classified as (
   select x.path,
    exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=x.path) as catalog_present,
    coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'site_id',p.site_id,'uploaded_by',p.uploaded_by,'source',p.source,'batch_id',p.batch_id,'deletion_requested_at',p.deletion_requested_at,'deletion_requested_by',p.deletion_requested_by) order by p.id) from public.photo_uploads p where p.storage_path=x.path),'[]'::jsonb) as photo_refs,
    coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'organization_id',r.organization_id,'site_id',r.site_id) order by r.id)
      from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where p.storage_path=x.path),'[]'::jsonb) as report_refs,
    coalesce((select jsonb_agg(to_jsonb(o) order by o.id) from storage.objects o where o.bucket_id='site-photos' and o.name=x.path),'[]'::jsonb) as catalog_rows,
    not exists(select 1 from public.photo_uploads p where p.storage_path=x.path and p.organization_id=v_org) as missing_registration,
    exists(select 1 from public.photo_uploads p where p.storage_path=x.path and p.deletion_requested_at is not null) as deletion_in_progress,
    (split_part(x.path,'/',1) is distinct from v_org::text or split_part(x.path,'/',2)='' or split_part(x.path,'/',3)='' or x.path ~ '(^|/)(\.{1,2})(/|$)' or position(chr(92) in x.path)>0
     or exists(select 1 from public.photo_uploads p where p.storage_path=x.path and split_part(x.path,'/',2) is distinct from p.uploaded_by::text)) as invalid_org_prefix,
    (exists(select 1 from public.photo_uploads p where p.storage_path=x.path and (p.organization_id is distinct from v_org or (p.site_id is not null and p.site_id<>p_site_id)))
     or (select count(*) from public.photo_uploads p where p.storage_path=x.path)>1
     or exists(select 1 from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where p.storage_path=x.path and (r.organization_id is distinct from v_org or r.site_id is distinct from p_site_id))
     or exists(select 1 from public.expense_reports e where e.receipt_photo_path=x.path and not exists(select 1 from site_expenses s where s.id=e.id))
     or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=x.path and not exists(select 1 from site_receipts s where s.id=r.id))
     or exists(select 1 from public.employee_advances a where a.receipt_photo_path=x.path and not exists(select 1 from site_advances s where s.id=a.id))
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.cash_submission_batch_id=p.batch_id and d.profile_id=p.uploaded_by and d.organization_id=p.organization_id
       where p.storage_path=x.path and d.cash_submission_result is not null
       and not exists(select 1 from site_batches b where b.batch_id=p.batch_id and b.profile_id=p.uploaded_by and p.organization_id=v_org))
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.organization_id=p.organization_id and d.profile_id=p.uploaded_by and d.cash_submission_batch_id=p.batch_id
       where p.storage_path=x.path and p.batch_id is not null and d.cash_submission_result is null)
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.draft_payload->>'batchId'=p.batch_id::text
       where p.storage_path=x.path and p.batch_id is not null and not exists(select 1 from site_active_drafts a where a.id=d.id))
    ) as shared_or_conflicting
   from paths x
 )
 select jsonb_build_object('submitted_line_batches',(select count(distinct batch_id) from site_batches),
  'submitted_drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from site_submissions d),'[]'::jsonb),
  'active_drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from site_active_drafts d),'[]'::jsonb),
  'paths',coalesce(jsonb_agg(jsonb_build_object('path',path,'catalog_present',catalog_present,
   'photo_refs',photo_refs,'report_refs',report_refs,'catalog_rows',catalog_rows,'missing_registration',missing_registration,
   'deletion_in_progress',deletion_in_progress,'invalid_org_prefix',invalid_org_prefix,
   'shared_or_conflicting',shared_or_conflicting,
   'disposition',case when shared_or_conflicting then 'preserve_shared'
     when invalid_org_prefix or missing_registration or deletion_in_progress then 'manual_review'
     when not catalog_present then 'catalog_missing' else 'eligible' end) order by path),'[]'::jsonb))
 into v_result from classified;
 return v_result;
end $function$;

-- private.site_purge_path_allowed(p_path text)
-- Source MD5: 19bbf631477532802a2694d71a580653
CREATE OR REPLACE FUNCTION private.site_purge_path_allowed(p_path text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
 select exists (
   select 1 from private.site_purge_grants g
   join public.sites s on s.id=g.site_id and s.organization_id=public.current_user_org_id()
   where g.actor_id=auth.uid() and g.expires_at>now()
   and s.status='closed' and g.preview->'storage_paths' ? p_path
   and public.current_user_feature_enabled('site_delete')
 )
$function$;

-- private.temporary_location_media_plan(p_temp_id uuid)
-- Source MD5: f74f6fe8da3b94be3d501a81e287d705
CREATE OR REPLACE FUNCTION private.temporary_location_media_plan(p_temp_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
 v_org uuid:=public.current_user_org_id();
 v_result jsonb;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false)
 or not exists(select 1 from public.temporary_locations where id=p_temp_id and organization_id=v_org) then
  raise exception '無權查閱案件附件' using errcode='42501';
 end if;
 with
 site_expenses as (select id,receipt_photo_path from public.expense_reports where organization_id=v_org and temporary_location_id=p_temp_id),
 site_receipts as (select r.id,r.proof_photo_path from public.cash_receipt_reports r
   where r.organization_id=v_org and r.temporary_location_id=p_temp_id),
 site_advances as (select a.id,a.receipt_photo_path from public.employee_advances a where a.organization_id=v_org
   and a.temporary_location_id=p_temp_id),
 site_submissions as (select d.id,d.profile_id,d.cash_submission_batch_id as batch_id,d.cash_submission_result,d.updated_at from public.line_flow_drafts d
   where d.organization_id=v_org and d.flow_type='purchase' and d.flow_status='completed'
   and ((d.cash_submission_result->>'kind'='expense' and exists(select 1 from site_expenses e where e.id::text=d.cash_submission_result->>'id'))
     or (d.cash_submission_result->>'kind'='receipt' and exists(select 1 from site_receipts r where r.id::text=d.cash_submission_result->>'id')))),
 site_batches as (select batch_id,profile_id from site_submissions where batch_id is not null),
 site_active_drafts as (select d.id,d.profile_id,d.draft_payload,d.flow_type,d.flow_status,d.updated_at from public.line_flow_drafts d where false),
 active_batches as (
  select distinct d.draft_payload->>'batchId' as batch_id,d.profile_id
  from site_active_drafts d where nullif(d.draft_payload->>'batchId','') is not null
 ),
 raw_paths as (
   select receipt_photo_path as path from site_expenses
   union all select proof_photo_path from site_receipts
   union all select receipt_photo_path from site_advances
   union all select p.storage_path from public.photo_uploads p join site_batches b on b.batch_id=p.batch_id and b.profile_id=p.uploaded_by where p.organization_id=v_org
   union all select p.storage_path from public.photo_uploads p join active_batches b on b.batch_id=p.batch_id::text and b.profile_id=p.uploaded_by where p.organization_id=v_org
 ),
 paths as (select distinct path from raw_paths where nullif(btrim(path),'') is not null),
 classified as (
   select x.path,
    exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=x.path) as catalog_present,
    coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'site_id',p.site_id,'uploaded_by',p.uploaded_by,'source',p.source,'batch_id',p.batch_id,'deletion_requested_at',p.deletion_requested_at,'deletion_requested_by',p.deletion_requested_by) order by p.id) from public.photo_uploads p where p.storage_path=x.path),'[]'::jsonb) as photo_refs,
    coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'organization_id',r.organization_id,'site_id',r.site_id) order by r.id)
      from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where p.storage_path=x.path),'[]'::jsonb) as report_refs,
    coalesce((select jsonb_agg(to_jsonb(o) order by o.id) from storage.objects o where o.bucket_id='site-photos' and o.name=x.path),'[]'::jsonb) as catalog_rows,
    not exists(select 1 from public.photo_uploads p where p.storage_path=x.path and p.organization_id=v_org) as missing_registration,
    exists(select 1 from public.photo_uploads p where p.storage_path=x.path and p.deletion_requested_at is not null) as deletion_in_progress,
    (split_part(x.path,'/',1) is distinct from v_org::text or split_part(x.path,'/',2)='' or split_part(x.path,'/',3)='' or x.path ~ '(^|/)(\.{1,2})(/|$)' or position(chr(92) in x.path)>0
     or exists(select 1 from public.photo_uploads p where p.storage_path=x.path and split_part(x.path,'/',2) is distinct from p.uploaded_by::text)) as invalid_org_prefix,
    (exists(select 1 from public.photo_uploads p where p.storage_path=x.path and (p.organization_id is distinct from v_org or p.site_id is not null))
     or (select count(*) from public.photo_uploads p where p.storage_path=x.path)>1
     or exists(select 1 from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where p.storage_path=x.path and true)
     or exists(select 1 from public.expense_reports e where e.receipt_photo_path=x.path and not exists(select 1 from site_expenses s where s.id=e.id))
     or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=x.path and not exists(select 1 from site_receipts s where s.id=r.id))
     or exists(select 1 from public.employee_advances a where a.receipt_photo_path=x.path and not exists(select 1 from site_advances s where s.id=a.id))
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.cash_submission_batch_id=p.batch_id and d.profile_id=p.uploaded_by and d.organization_id=p.organization_id
       where p.storage_path=x.path and d.cash_submission_result is not null
       and not exists(select 1 from site_batches b where b.batch_id=p.batch_id and b.profile_id=p.uploaded_by and p.organization_id=v_org))
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.organization_id=p.organization_id and d.profile_id=p.uploaded_by and d.cash_submission_batch_id=p.batch_id
       where p.storage_path=x.path and p.batch_id is not null and d.cash_submission_result is null)
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.draft_payload->>'batchId'=p.batch_id::text
       where p.storage_path=x.path and p.batch_id is not null and not exists(select 1 from site_active_drafts a where a.id=d.id))
    ) as shared_or_conflicting
   from paths x
 )
 select jsonb_build_object('submitted_line_batches',(select count(distinct batch_id) from site_batches),
  'submitted_drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from site_submissions d),'[]'::jsonb),
  'active_drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from site_active_drafts d),'[]'::jsonb),
  'paths',coalesce(jsonb_agg(jsonb_build_object('path',path,'catalog_present',catalog_present,
   'photo_refs',photo_refs,'report_refs',report_refs,'catalog_rows',catalog_rows,'missing_registration',missing_registration,
   'deletion_in_progress',deletion_in_progress,'invalid_org_prefix',invalid_org_prefix,
   'shared_or_conflicting',shared_or_conflicting,
   'disposition',case when shared_or_conflicting then 'preserve_shared'
     when invalid_org_prefix or missing_registration or deletion_in_progress then 'manual_review'
     when not catalog_present then 'catalog_missing' else 'eligible' end) order by path),'[]'::jsonb))
 into v_result from classified;
 return v_result;
end $function$;
