-- Current production routine definitions; schema reference only.
-- NOT a migration; not safe to execute directly. Ownership and ACL are recorded separately.
-- Captured 2026-12-09. No business rows or credentials exported.

-- public.delete_attendance_correction_confirmed(p_id uuid, p_preview jsonb)
-- Source MD5: d0ebb4294277b98493b189ab3e4cb23f
CREATE OR REPLACE FUNCTION public.delete_attendance_correction_confirmed(p_id uuid, p_preview jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid(); v_current jsonb; v_row jsonb;
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可刪除補打卡' using errcode='42501'; end if;
 select to_jsonb(c) into v_row from public.attendance_corrections c where id=p_id and organization_id=v_org for update;
 if not found then raise exception '找不到補打卡申請' using errcode='42501'; end if;
 v_current:=public.get_attendance_correction_delete_preview(p_id);
 if p_preview is distinct from v_current then raise exception '補打卡申請已變更，請重新確認'; end if;
 if exists(select 1 from pg_constraint where contype='f' and confrelid='public.attendance_corrections'::regclass) then raise exception '存在未確認的補打卡關聯'; end if;
 delete from public.attendance_corrections where id=p_id and organization_id=v_org;
 if not found then raise exception '補打卡刪除未確認'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select v_org,'attendance.correction.delete',v_actor,name,'attendance_correction',p_id::text,v_row::text,'ok' from public.profiles where id=v_actor and organization_id=v_org;
 if not found then raise exception '補打卡刪除稽核失敗'; end if;
 return v_current;
end $function$;

-- public.delete_billing_confirmed(p_kind text, p_id uuid, p_preview jsonb)
-- Source MD5: f6dc12a222f04131c543e3ed088b2ada
CREATE OR REPLACE FUNCTION public.delete_billing_confirmed(p_kind text, p_id uuid, p_preview jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); actor uuid:=auth.uid(); s jsonb; preview jsonb; docs uuid[]; m uuid; sid uuid; restored record;
begin
 if actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) or not coalesce(public.current_user_feature_enabled('quotes'),false)
 then raise exception '無權永久刪除請款' using errcode='42501'; end if;
 lock table public.quotations,public.billing_milestones,public.billing_documents,public.billing_document_items,public.payment_allocations,public.advance_applications,public.customer_payments,public.customer_advances,public.customer_credit_notes in share row exclusive mode nowait;
 s:=private.billing_delete_scope(p_kind,p_id);
 preview:=public.get_billing_delete_preview(p_kind,p_id);
 if preview is distinct from p_preview then raise exception '請款資料已變更，請重新確認'; end if;
 select coalesce(array_agg(x::uuid),array[]::uuid[]) into docs from jsonb_array_elements_text(s->'documentIds') x;
 m:=(s->>'milestoneId')::uuid;
 sid:=(s->>'siteId')::uuid;
 if exists(select 1 from pg_constraint k
 join pg_class ch on ch.oid=k.conrelid join pg_class pa on pa.oid=k.confrelid
 join pg_namespace ns on ns.oid=ch.relnamespace
 left join pg_attribute ca on ca.attrelid=k.conrelid and ca.attnum=k.conkey[1]
 left join pg_attribute pc on pc.attrelid=k.confrelid and pc.attnum=k.confkey[1]
 where k.contype='f' and k.confrelid in ('public.billing_milestones'::regclass,'public.billing_documents'::regclass,'public.billing_document_items'::regclass,'public.payment_allocations'::regclass,'public.advance_applications'::regclass,'public.customer_credit_notes'::regclass)
 and not (ns.nspname='public' and cardinality(k.conkey)=1 and cardinality(k.confkey)=1 and pc.attname='id'
 and (pa.relname||':'||ch.relname||'.'||ca.attname) in ('billing_milestones:billing_documents.milestone_id','billing_documents:billing_document_items.billing_document_id','billing_documents:payment_allocations.billing_document_id','billing_documents:advance_applications.billing_document_id','billing_documents:customer_credit_notes.billing_document_id')))
 then raise exception '存在未確認的請款關聯，未執行刪除'; end if;
 -- Return allocated advances to the available balance, without changing receipts.
 -- Derive the delta after deleting applications: existing installations may have
 -- an application-delete trigger that already returns the allocated amount.
 for restored in
  select a.id,a.amount,a.remaining_amount,sum(x.amount) as released
  from public.customer_advances a join public.advance_applications x on x.advance_id=a.id
  where x.billing_document_id=any(docs) and a.organization_id=v_org
  group by a.id,a.amount,a.remaining_amount
 loop
  if restored.remaining_amount+restored.released>restored.amount then
   raise exception '預收款抵充餘額不一致，未執行刪除';
  end if;
  delete from public.advance_applications where advance_id=restored.id and billing_document_id=any(docs) and organization_id=v_org;
  update public.customer_advances set remaining_amount=restored.remaining_amount+restored.released
  where id=restored.id and organization_id=v_org and remaining_amount=restored.remaining_amount;
  if not exists(select 1 from public.customer_advances where id=restored.id and remaining_amount=restored.remaining_amount+restored.released)
  then raise exception '預收款餘額未確認'; end if;
 end loop;
 delete from public.payment_allocations where billing_document_id=any(docs) and organization_id=v_org;
 delete from public.customer_credit_notes where billing_document_id=any(docs) and organization_id=v_org;
 insert into private.site_finance_purge_context(transaction_id,actor_id,organization_id,site_id,relation_name,row_id)
 select txid_current(),actor,v_org,sid,x.kind,x.id from (
 select 'billing_documents' kind,id from public.billing_documents where id=any(docs) and organization_id=v_org
 union all select 'billing_document_items',id from public.billing_document_items where billing_document_id=any(docs) and organization_id=v_org
 ) x;
 delete from public.billing_document_items where billing_document_id=any(docs) and organization_id=v_org;
 delete from public.billing_documents where id=any(docs) and organization_id=v_org;
 if p_kind='milestone' then
  delete from public.billing_milestones where id=m and organization_id=v_org;
  if not found then raise exception '請款節點刪除未確認'; end if;
 else
  update public.billing_milestones set status='planned',updated_at=now()
  where id=m and organization_id=v_org and status='billed'
  and not exists(select 1 from public.billing_documents where milestone_id=m and status='issued');
 end if;
 if exists(select 1 from public.billing_documents where id=any(docs)) then raise exception '請款文件刪除未確認'; end if;
 delete from private.site_finance_purge_context where transaction_id=txid_current() and actor_id=actor and site_id=sid;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select v_org,'billing.'||p_kind||'.delete',actor,name,p_kind,p_id::text,s::text,'ok' from public.profiles where id=actor and organization_id=v_org;
 if not found then raise exception '請款刪除稽核失敗'; end if;
 return preview;
end $function$;

-- public.delete_construction_report_confirmed(p_report_id uuid, p_preview jsonb)
-- Source MD5: 4ed03dffcf4b35b10669cb9043def3f6
CREATE OR REPLACE FUNCTION public.delete_construction_report_confirmed(p_report_id uuid, p_preview jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
end $function$;

-- public.delete_construction_report_with_photo_confirmed(p_report_id uuid, p_preview jsonb)
-- Source MD5: 8f9cf7a7e3e83ff1deaac87d4a48df80
CREATE OR REPLACE FUNCTION public.delete_construction_report_with_photo_confirmed(p_report_id uuid, p_preview jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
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
end $function$;

-- public.delete_empty_site_confirmed(p_site_id uuid, p_confirm_name text, p_expected_inventory jsonb)
-- Source MD5: d25f8ff9427cb71b36f03407b5eb669b
CREATE OR REPLACE FUNCTION public.delete_empty_site_confirmed(p_site_id uuid, p_confirm_name text, p_expected_inventory jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid(); v_name text; v_current jsonb;
begin
 if v_actor is null or v_org is null or coalesce(public.current_user_is_boss_like(),false)
 or not coalesce(public.current_user_feature_enabled('site_delete'),false)
 then raise exception '無權執行個別工地刪除' using errcode='42501'; end if;
 select name into v_name from public.profiles where id=v_actor and organization_id=v_org and coalesce(account_status,'active')='active';
 if not found then raise exception '無權執行個別工地刪除' using errcode='42501'; end if;
 perform 1 from public.sites where id=p_site_id and organization_id=v_org for update nowait;
 if not found then raise exception '找不到工地或無權刪除' using errcode='42501'; end if;
 lock table public.line_event_leases,public.notices,public.line_flow_drafts,public.attendance_corrections in share row exclusive mode nowait;
 if exists(select 1 from public.line_event_leases l join public.profiles p on p.line_user_id=l.line_user_id where p.organization_id=v_org and l.expires_at>clock_timestamp())
 then raise exception '團隊 LINE 操作處理中，請完成後重新預覽' using errcode='55P03'; end if;
 v_current:=public.get_empty_site_delete_preview(p_site_id);
 if p_confirm_name is distinct from v_current->>'site_name' then raise exception '案件名稱確認不符'; end if;
 if p_expected_inventory is distinct from v_current then raise exception '案件關聯已變更，請重新預覽'; end if;
 delete from public.sites where id=p_site_id and organization_id=v_org;
 if not found then raise exception '案件未確認刪除'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 values(v_org,'site.delete',v_actor,v_name,'site',p_site_id::text,v_current::text,'ok');
 return jsonb_build_object('site_id',p_site_id,'storage_pending',0);
end $function$;

-- public.delete_field_finance_confirmed(p_kind text, p_id uuid, p_preview jsonb)
-- Source MD5: 56b9a1d496c17fdaa4f373b1de17349f
CREATE OR REPLACE FUNCTION public.delete_field_finance_confirmed(p_kind text, p_id uuid, p_preview jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid(); s jsonb; current_preview jsonb; m jsonb; e uuid[]; r uuid[]; a uuid[]; photos uuid[]; drafts uuid[]; pending int; pay_ids uuid[];
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可永久刪除收支' using errcode='42501'; end if;
 lock table public.expense_reports,public.cash_receipt_reports,public.employee_advances,public.receipt_payment_links,public.photo_uploads,public.construction_reports,public.line_flow_drafts,public.line_event_leases,public.customer_payments,public.payment_allocations,public.customer_refunds,public.billing_documents in share row exclusive mode nowait;
 if exists(select 1 from public.line_event_leases l join public.profiles p on p.line_user_id=l.line_user_id where p.organization_id=v_org and l.expires_at>clock_timestamp()) then raise exception '團隊 LINE 操作處理中，請稍後重新確認' using errcode='55P03'; end if;
 s:=private.field_finance_delete_scope(p_kind,p_id);
 current_preview:=public.get_field_finance_delete_preview(p_kind,p_id);
 if p_preview is distinct from current_preview then raise exception '收支資料已變更，請重新確認'; end if;
 select coalesce(array_agg(x::uuid),array[]::uuid[]) into e from jsonb_array_elements_text(s->'expenseIds') x;
 select coalesce(array_agg(x::uuid),array[]::uuid[]) into r from jsonb_array_elements_text(s->'receiptIds') x;
 select coalesce(array_agg(x::uuid),array[]::uuid[]) into a from jsonb_array_elements_text(s->'advanceIds') x;
 select coalesce(array_agg(x::uuid),array[]::uuid[]) into pay_ids from jsonb_array_elements_text(s->'paymentIds') x;
 m:=s->'media';
 if exists(select 1 from public.sites where id=p_id) or exists(select 1 from public.temporary_locations where id=p_id) or exists(select 1 from private.site_purge_media_cleanup where site_id=p_id) then raise exception '清除識別碼重複'; end if;
 if exists(select 1 from jsonb_array_elements(m->'paths') x where x->>'disposition' not in ('eligible','preserve_shared')
 or (x->>'invalid_org_prefix')::boolean or (x->>'missing_registration')::boolean or (x->>'deletion_in_progress')::boolean
 or jsonb_array_length(x->'photo_refs')<>1 or jsonb_array_length(x->'catalog_rows')<>1) then raise exception '附件關聯異常，未執行刪除'; end if;
 select coalesce(array_agg((x->>'id')::uuid),array[]::uuid[]) into drafts from jsonb_array_elements(m->'submitted_drafts') x;
 select coalesce(array_agg((p->>'id')::uuid),array[]::uuid[]) into photos from jsonb_array_elements(m->'paths') x cross join lateral jsonb_array_elements(x->'photo_refs') p where x->>'disposition'='eligible';
 if exists(select 1 from public.photo_uploads p where p.id=any(photos) and (p.organization_id is distinct from v_org or p.site_id is not null or (p.batch_id is not null and not exists(select 1 from public.line_flow_drafts d where d.id=any(drafts) and d.cash_submission_batch_id=p.batch_id and d.profile_id=p.uploaded_by))))
 or exists(select 1 from public.line_flow_drafts d join public.photo_uploads p on p.batch_id=d.cash_submission_batch_id where d.id=any(drafts) and (p.organization_id is distinct from v_org or p.uploaded_by is distinct from d.profile_id or not p.id=any(photos)))
 then raise exception '附件批次關聯異常，未執行刪除'; end if;
 if exists(select 1 from pg_constraint k where k.contype='f' and k.confrelid in ('public.expense_reports'::regclass,'public.employee_advances'::regclass,'public.cash_receipt_reports'::regclass,'public.photo_uploads'::regclass,'public.customer_payments'::regclass,'public.payment_allocations'::regclass,'public.customer_refunds'::regclass,'public.receipt_payment_links'::regclass)
 and not (cardinality(k.conkey)=1 and cardinality(k.confkey)=1 and k.confkey[1]=(select attnum from pg_attribute where attrelid=k.confrelid and attname='id' and not attisdropped) and
 ((k.confrelid='public.expense_reports'::regclass and k.conrelid='public.employee_advances'::regclass and k.conkey[1]=(select attnum from pg_attribute where attrelid=k.conrelid and attname='expense_report_id' and not attisdropped))
 or (k.confrelid='public.cash_receipt_reports'::regclass and k.conrelid='public.receipt_payment_links'::regclass and k.conkey[1]=(select attnum from pg_attribute where attrelid=k.conrelid and attname='receipt_id' and not attisdropped))
 or (k.confrelid='public.customer_payments'::regclass and k.conrelid in ('public.receipt_payment_links'::regclass,'public.payment_allocations'::regclass,'public.customer_refunds'::regclass) and k.conkey[1]=(select attnum from pg_attribute where attrelid=k.conrelid and attname='payment_id' and not attisdropped))
 or (k.confrelid='public.photo_uploads'::regclass and k.conrelid='public.construction_reports'::regclass and k.conkey[1]=(select attnum from pg_attribute where attrelid=k.conrelid and attname='photo_upload_id' and not attisdropped)))))
 then raise exception '存在未確認的收支關聯，未執行刪除'; end if;
 insert into private.site_purge_media_cleanup(site_id,site_name,organization_id,actor_id,storage_path,object_id,object_version)
 select p_id,'收支：'||(s->>'description'),v_org,v_actor,x->>'path',(x->'catalog_rows'->0->>'id')::uuid,x->'catalog_rows'->0->>'version'
 from jsonb_array_elements(m->'paths') x where x->>'disposition'='eligible';
 get diagnostics pending=row_count;
 delete from public.receipt_payment_links where receipt_id=any(r) and payment_id=any(pay_ids) and organization_id=v_org;
 delete from public.payment_allocations where payment_id=any(pay_ids) and organization_id=v_org;
 delete from public.customer_refunds where payment_id=any(pay_ids) and organization_id=v_org;
 delete from public.customer_payments where id=any(pay_ids) and organization_id=v_org;
 delete from public.employee_advances where id=any(a) and organization_id=v_org;
 delete from public.expense_reports where id=any(e) and organization_id=v_org;
 delete from public.cash_receipt_reports where id=any(r) and organization_id=v_org;
 delete from public.photo_uploads where id=any(photos) and organization_id=v_org;
 delete from public.line_flow_drafts where id=any(drafts) and organization_id=v_org;
 if exists(select 1 from public.employee_advances where id=any(a)) or exists(select 1 from public.expense_reports where id=any(e)) or exists(select 1 from public.cash_receipt_reports where id=any(r)) or exists(select 1 from public.customer_payments where id=any(pay_ids)) then raise exception '收支刪除未確認'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select v_org,'field_finance.'||p_kind||'.delete',v_actor,name,p_kind,p_id::text,s::text,'ok' from public.profiles where id=v_actor and organization_id=v_org;
 if not found then raise exception '收支刪除稽核失敗'; end if;
 return current_preview||jsonb_build_object('storage_pending',pending);
end $function$;

-- public.delete_location_checkin_confirmed(p_location_id uuid, p_preview jsonb)
-- Source MD5: 08c97865ec5bc51d2f9eb8a6565e44d5
CREATE OR REPLACE FUNCTION public.delete_location_checkin_confirmed(p_location_id uuid, p_preview jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_row public.location_checkins%rowtype; v_preview jsonb;
begin
 if auth.uid() is null or public.current_user_org_id() is null or not coalesce(public.current_user_is_boss_like(),false)
 then raise exception '無權刪除施工地點紀錄' using errcode='42501'; end if;
 select * into v_row from public.location_checkins where id=p_location_id and organization_id=public.current_user_org_id() for update;
 if not found then raise exception '找不到地點紀錄或無權操作' using errcode='42501'; end if;
 v_preview:=public.get_location_checkin_delete_preview(p_location_id);
 if p_preview is distinct from v_preview then raise exception '地點紀錄已變更，請重新確認'; end if;
 delete from public.location_checkins where id=v_row.id and organization_id=v_row.organization_id;
 if not found then raise exception '地點紀錄刪除未完成'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select v_row.organization_id,'location_checkin.delete',auth.uid(),p.name,'location_checkin',v_row.id::text,
  (v_preview-'revision')::text,'ok' from public.profiles p where p.id=auth.uid() and p.organization_id=v_row.organization_id;
 if not found then raise exception '地點刪除稽核未完成'; end if;
 return v_preview;
end $function$;

-- public.delete_quote_confirmed(p_id uuid, p_preview jsonb)
-- Source MD5: 5bfd6abe731559069b77dac92d75cfd6
CREATE OR REPLACE FUNCTION public.delete_quote_confirmed(p_id uuid, p_preview jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid(); s jsonb; p jsonb; sid uuid; bills uuid[]; milestones uuid[]; changes uuid[]; payments uuid[]; advances uuid[]; receipts uuid[];
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) or not coalesce(public.current_user_feature_enabled('quotes'),false) then raise exception '無權永久刪除報價' using errcode='42501'; end if;
 lock table public.quotations,public.quotation_items,public.quotation_versions,public.billing_milestones,public.billing_documents,public.billing_document_items,public.change_orders,public.change_order_items,public.customer_payments,public.payment_allocations,public.customer_advances,public.advance_applications,public.customer_credit_notes,public.customer_refunds,public.case_operating_costs,public.cash_receipt_reports,public.receipt_payment_links in share row exclusive mode nowait;
 s:=private.quote_delete_scope(p_id);
 p:=public.get_quote_delete_preview(p_id);
 if p is distinct from p_preview then raise exception '報價資料已變更，請重新確認'; end if;
 sid:=(s->>'siteId')::uuid;
 select coalesce(array_agg(x::uuid),array[]::uuid[]) into bills from jsonb_array_elements_text(s->'billIds') x;
 select coalesce(array_agg(x::uuid),array[]::uuid[]) into milestones from jsonb_array_elements_text(s->'milestoneIds') x;
 select coalesce(array_agg(x::uuid),array[]::uuid[]) into changes from jsonb_array_elements_text(s->'changeIds') x;
 select coalesce(array_agg(x::uuid),array[]::uuid[]) into payments from jsonb_array_elements_text(s->'paymentIds') x;
 select coalesce(array_agg(x::uuid),array[]::uuid[]) into advances from jsonb_array_elements_text(s->'advanceIds') x;
 select coalesce(array_agg(x::uuid),array[]::uuid[]) into receipts from jsonb_array_elements_text(s->'receiptIds') x;
 if exists(select 1 from pg_constraint k join pg_class pa on pa.oid=k.confrelid join pg_namespace pn on pn.oid=pa.relnamespace join pg_class ch on ch.oid=k.conrelid join pg_namespace cn on cn.oid=ch.relnamespace
 left join pg_attribute ca on ca.attrelid=k.conrelid and ca.attnum=k.conkey[1]
 left join pg_attribute pc on pc.attrelid=k.confrelid and pc.attnum=k.confkey[1]
 where k.contype='f' and pn.nspname='public' and pa.relname in ('quotations','quotation_items','quotation_versions','billing_milestones','billing_documents','billing_document_items','change_orders','change_order_items','customer_payments','payment_allocations','customer_advances','advance_applications','customer_credit_notes','customer_refunds','case_operating_costs','receipt_payment_links')
 and (cn.nspname<>'public' or cardinality(k.conkey)<>1 or cardinality(k.confkey)<>1 or pc.attname<>'id' or (pa.relname||':'||ch.relname||'.'||ca.attname) not in (
 'quotations:quotation_items.quotation_id','quotations:quotation_versions.quotation_id','quotations:billing_milestones.quotation_id','quotations:billing_documents.quotation_id','quotations:change_orders.quotation_id','quotations:customer_payments.quotation_id','quotations:customer_advances.quotation_id','quotations:customer_credit_notes.quotation_id','quotations:customer_refunds.quotation_id','quotations:case_operating_costs.quotation_id','quotations:cash_receipt_reports.quotation_id','billing_milestones:billing_documents.milestone_id','billing_documents:billing_document_items.billing_document_id','billing_documents:payment_allocations.billing_document_id','billing_documents:advance_applications.billing_document_id','billing_documents:customer_credit_notes.billing_document_id','change_orders:change_order_items.change_order_id','customer_payments:payment_allocations.payment_id','customer_payments:customer_refunds.payment_id','customer_payments:receipt_payment_links.payment_id','customer_advances:advance_applications.advance_id')))
 then raise exception '存在未確認的報價關聯，未執行刪除'; end if;
 insert into private.site_finance_purge_context(transaction_id,actor_id,organization_id,site_id,relation_name,row_id)
 select txid_current(),v_actor,v_org,sid,x.kind,x.id from (
 select 'quotation_items' kind,id from public.quotation_items where quotation_id=p_id and organization_id=v_org
 union all select 'quotation_versions',id from public.quotation_versions where quotation_id=p_id and organization_id=v_org
 union all select 'billing_documents',id from public.billing_documents where id=any(bills) and organization_id=v_org
 union all select 'billing_document_items',id from public.billing_document_items where billing_document_id=any(bills) and organization_id=v_org
 union all select 'change_order_items',id from public.change_order_items where change_order_id=any(changes) and organization_id=v_org
 ) x;
 delete from public.receipt_payment_links where receipt_id=any(receipts) and payment_id=any(payments) and organization_id=v_org;
 update public.cash_receipt_reports set quotation_id=null where id=any(receipts) and organization_id=v_org and quotation_id=p_id;
 delete from public.payment_allocations where payment_id=any(payments) and billing_document_id=any(bills) and organization_id=v_org;
 delete from public.advance_applications where advance_id=any(advances) and billing_document_id=any(bills) and organization_id=v_org;
 delete from public.customer_refunds where quotation_id=p_id and organization_id=v_org;
 delete from public.customer_credit_notes where quotation_id=p_id and organization_id=v_org;
 delete from public.customer_payments where id=any(payments) and organization_id=v_org;
 delete from public.customer_advances where id=any(advances) and organization_id=v_org;
 delete from public.case_operating_costs where quotation_id=p_id and organization_id=v_org;
 delete from public.billing_document_items where billing_document_id=any(bills) and organization_id=v_org;
 delete from public.billing_documents where id=any(bills) and organization_id=v_org;
 delete from public.billing_milestones where id=any(milestones) and organization_id=v_org;
 delete from public.change_order_items where change_order_id=any(changes) and organization_id=v_org;
 delete from public.change_orders where id=any(changes) and organization_id=v_org;
 delete from public.quotation_versions where quotation_id=p_id and organization_id=v_org;
 delete from public.quotation_items where quotation_id=p_id and organization_id=v_org;
 delete from public.quotations where id=p_id and organization_id=v_org;
 if not found then raise exception '報價刪除未確認'; end if;
 delete from private.site_finance_purge_context where transaction_id=txid_current() and actor_id=v_actor and site_id=sid;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select v_org,'quotation.delete',v_actor,name,'quotation',p_id::text,s::text,'ok' from public.profiles where id=v_actor and organization_id=v_org;
 if not found then raise exception '報價刪除稽核失敗'; end if;
 return p;
end $function$;

-- public.delete_quote_version_confirmed(p_id uuid, p_preview jsonb)
-- Source MD5: a0f96328e00e262eb42e1341ba2fc034
CREATE OR REPLACE FUNCTION public.delete_quote_version_confirmed(p_id uuid, p_preview jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid(); p jsonb; original jsonb;
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) or not coalesce(public.current_user_feature_enabled('quotes'),false) then raise exception '無權永久刪除報價版本' using errcode='42501'; end if;
 lock table public.quotations,public.quotation_versions in share row exclusive mode nowait;
 p:=public.get_quote_version_delete_preview(p_id);
 if p is distinct from p_preview then raise exception '報價版本已變更，請重新確認'; end if;
 if exists(select 1 from pg_constraint where contype='f' and confrelid='public.quotation_versions'::regclass) then raise exception '存在未確認的報價版本關聯'; end if;
 select to_jsonb(v) into original from public.quotation_versions v where id=p_id and organization_id=v_org;
 insert into private.site_finance_purge_context(transaction_id,actor_id,organization_id,site_id,relation_name,row_id)
 values(txid_current(),v_actor,v_org,(p->>'siteId')::uuid,'quotation_versions',p_id);
 delete from public.quotation_versions where id=p_id and organization_id=v_org;
 if not found then raise exception '版本刪除未確認'; end if;
 delete from private.site_finance_purge_context where transaction_id=txid_current() and actor_id=v_actor and relation_name='quotation_versions' and row_id=p_id;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select v_org,'quotation.version.delete',v_actor,name,'quotation_version',p_id::text,original::text,'ok' from public.profiles where id=v_actor and organization_id=v_org;
 if not found then raise exception '版本刪除稽核失敗'; end if;
 return p;
end $function$;

-- public.delete_salary_confirmed(p_kind text, p_id uuid, p_preview jsonb)
-- Source MD5: dd79530bc1e08c86362b15a9d9dcb122
CREATE OR REPLACE FUNCTION public.delete_salary_confirmed(p_kind text, p_id uuid, p_preview jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid(); v_current jsonb; v_row jsonb; v_corrections jsonb:='[]'; v_employee uuid; v_year int; v_month int;
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可刪除薪資' using errcode='42501'; end if;
 -- Existing period advisory locks prevent concurrent statement generation/release.
 case p_kind
 when 'setting' then select s.user_id,extract(year from s.effective_from)::int,extract(month from s.effective_from)::int into v_employee,v_year,v_month from public.employee_pay_settings s where id=p_id and organization_id=v_org;
 when 'entry' then select e.user_id,e.period_year,e.period_month into v_employee,v_year,v_month from public.salary_entries e where id=p_id and organization_id=v_org;
 when 'payment' then select p.employee_id,p.settlement_year,p.settlement_month into v_employee,v_year,v_month from public.salary_payments p where id=p_id and organization_id=v_org;
 when 'statement' then select s.employee_id,s.period_year,s.period_month into v_employee,v_year,v_month from public.salary_statements s where id=p_id and organization_id=v_org;
 when 'correction' then select e.user_id,e.period_year,e.period_month into v_employee,v_year,v_month from public.salary_entry_corrections c join public.salary_entries e on e.id=c.salary_entry_id and e.organization_id=c.organization_id where c.id=p_id and c.organization_id=v_org;
 else raise exception '薪資刪除類型無效';
 end case;
 if v_employee is null then raise exception '找不到薪資資料' using errcode='42501'; end if;
 if not pg_try_advisory_xact_lock(hashtextextended(v_org::text||':'||v_employee::text||':'||v_year::text||':'||v_month::text,0)) then raise exception '此成員薪資結算處理中，請稍後再操作' using errcode='55P03'; end if;
 if p_kind='setting' then
  perform 1 from public.profiles where id=v_employee and organization_id=v_org for update nowait;
  if not found then raise exception '找不到組織成員' using errcode='42501'; end if;
  lock table public.employee_pay_settings in share row exclusive mode nowait;
 end if;
 lock table public.salary_entries,public.salary_payments,public.salary_statements,public.salary_entry_corrections in share row exclusive mode nowait;
 v_current:=public.get_salary_delete_preview(p_kind,p_id);
 if p_preview is distinct from v_current then raise exception '薪資資料已變更，請重新確認'; end if;
 if exists(select 1 from pg_constraint k join pg_class child on child.oid=k.conrelid join pg_namespace n on n.oid=child.relnamespace
 left join pg_attribute col on col.attrelid=k.conrelid and col.attnum=k.conkey[1]
 left join pg_attribute parentcol on parentcol.attrelid=k.confrelid and parentcol.attnum=k.confkey[1]
 where k.contype='f' and k.confrelid in ('public.salary_entries'::regclass,'public.salary_payments'::regclass,'public.salary_statements'::regclass,'public.salary_entry_corrections'::regclass)
 and not (k.confrelid='public.salary_entries'::regclass and n.nspname='public' and child.relname='salary_entry_corrections'
 and cardinality(k.conkey)=1 and cardinality(k.confkey)=1 and col.attname='salary_entry_id' and parentcol.attname='id'))
 then raise exception '存在未確認的薪資關聯，未執行刪除'; end if;
 case p_kind
 when 'setting' then
  select to_jsonb(s) into v_row from public.employee_pay_settings s where id=p_id and organization_id=v_org;
  if exists(select 1 from pg_constraint where contype='f' and confrelid='public.employee_pay_settings'::regclass) then raise exception '存在未確認的薪資設定關聯'; end if;
  delete from public.employee_pay_settings where id=p_id and organization_id=v_org;
  if not found then raise exception '薪資設定刪除未確認'; end if;
  -- Keep the profile classification if no historical setting remains; without a setting the existing daily generator returns no entries.
  update public.profiles p set pay_type=(select s.pay_type::public.pay_type from public.employee_pay_settings s where s.organization_id=v_org and s.user_id=v_employee order by s.effective_from desc limit 1)
  where p.id=v_employee and p.organization_id=v_org and exists(select 1 from public.employee_pay_settings s where s.organization_id=v_org and s.user_id=v_employee);
  perform 1;
 when 'entry' then
  select to_jsonb(e) into v_row from public.salary_entries e where id=p_id and organization_id=v_org;
  select coalesce(jsonb_agg(to_jsonb(c) order by c.id),'[]') into v_corrections from public.salary_entry_corrections c where salary_entry_id=p_id and organization_id=v_org;
  if v_row->>'source'='attendance_daily' and v_row->>'category'='base' and v_row->>'attendance_date' is not null then
   insert into private.deleted_daily_wage_dates(organization_id,user_id,attendance_date)
   values(v_org,v_employee,(v_row->>'attendance_date')::date) on conflict do nothing;
  end if;
  delete from public.salary_entry_corrections where salary_entry_id=p_id and organization_id=v_org;
  delete from public.salary_entries where id=p_id and organization_id=v_org;
 when 'payment' then
  select to_jsonb(p) into v_row from public.salary_payments p where id=p_id and organization_id=v_org;
  delete from public.salary_payments where id=p_id and organization_id=v_org;
 when 'statement' then
  select to_jsonb(s) into v_row from public.salary_statements s where id=p_id and organization_id=v_org;
  delete from public.salary_statements where id=p_id and organization_id=v_org;
 when 'correction' then
  select to_jsonb(c) into v_row from public.salary_entry_corrections c where id=p_id and organization_id=v_org;
  delete from public.salary_entry_corrections where id=p_id and organization_id=v_org;
 end case;
 if not found then raise exception '薪資刪除未確認'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select v_org,'salary.'||p_kind||'.delete',v_actor,name,case p_kind when 'setting' then 'employee_pay_settings' when 'statement' then 'salary_statement' when 'payment' then 'salary_payment' when 'correction' then 'salary_entry_correction' else 'salary_entry' end,p_id::text,(jsonb_build_object('record',v_row,'corrections',v_corrections,'preview',v_current))::text,'ok'
 from public.profiles where id=v_actor and organization_id=v_org;
 if not found then raise exception '薪資刪除稽核失敗'; end if;
 return v_current;
end $function$;

-- public.delete_site_atomic(p_site_id uuid)
-- Source MD5: 8d9564f7ddc391b0f37bfc3c7f8fbe17
CREATE OR REPLACE FUNCTION public.delete_site_atomic(p_site_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 v_actor uuid := auth.uid();
 v_org uuid := public.current_user_org_id();
 v_name text;
 v_site public.sites%rowtype;
 v_quotes uuid[];
 v_attendance jsonb;
 v_expenses jsonb;
 v_receipts jsonb;
begin
 if v_actor is null or v_org is null or not public.current_user_feature_enabled('site_delete') then
  raise exception '無權刪除案件' using errcode='42501';
 end if;
 select name into v_name from public.profiles where id=v_actor and organization_id=v_org and coalesce(account_status,'active')<>'disabled';
 if not found then raise exception '無權刪除案件' using errcode='42501'; end if;
 -- Parent lock serializes FK references; child locks serialize existing reviews.
 select * into v_site from public.sites where id=p_site_id and organization_id=v_org for update;
 if not found then raise exception '找不到工地或無權刪除'; end if;
 perform 1 from public.expense_reports where site_id=p_site_id order by id for update;
 perform 1 from public.cash_receipt_reports where site_id=p_site_id order by id for update;
 perform 1 from public.quotations where project_id=p_site_id order by id for update;
 select coalesce(array_agg(id),array[]::uuid[]) into v_quotes from public.quotations where project_id=p_site_id;
 -- Do not let a legacy cross-organization association be rewritten by this RPC.
 if exists(select 1 from public.expense_reports where site_id=p_site_id and organization_id is distinct from v_org)
 or exists(select 1 from public.cash_receipt_reports where site_id=p_site_id and organization_id is distinct from v_org)
 or exists(select 1 from public.quotations where project_id=p_site_id and organization_id is distinct from v_org)
 or exists(select 1 from public.attendance where site_id=p_site_id and organization_id is distinct from v_org)
 then raise exception '案件關聯資料組織不一致，請聯絡管理員'; end if;
 if exists(select 1 from public.expense_reports where site_id=p_site_id and status='confirmed')
 or exists(select 1 from public.cash_receipt_reports where site_id=p_site_id and (status='confirmed' or site_sequence_no is not null))
 or exists(select 1 from public.receipt_payment_links l join public.cash_receipt_reports r on r.id=l.receipt_id where r.site_id=p_site_id)
 then raise exception '案件已有已確認或歷史帳務，請結案封存'; end if;
 if exists(select 1 from public.photo_uploads where site_id=p_site_id)
 or exists(select 1 from public.construction_reports where site_id=p_site_id)
 or exists(select 1 from public.site_defects where site_id=p_site_id)
 or exists(select 1 from public.daily_logs where site_id=p_site_id)
 or exists(select 1 from public.employee_advances where site_id=p_site_id)
 or exists(select 1 from public.salary_entries where site_id=p_site_id)
 or exists(select 1 from public.location_checkins where site_id=p_site_id)
 or exists(select 1 from public.attendance_corrections where proposed_site_id=p_site_id)
 then raise exception '案件已有附件或施工歷史資料，請結案封存'; end if;
 if exists(select 1 from public.quotations where id=any(v_quotes) and
   (status::text<>'draft' or workflow_status is distinct from 'editing' or current_version>0 or last_exported_at is not null))
 or exists(select 1 from public.quotation_versions where quotation_id=any(v_quotes))
 or exists(select 1 from public.billing_milestones where quotation_id=any(v_quotes))
 or exists(select 1 from public.billing_documents where quotation_id=any(v_quotes))
 or exists(select 1 from public.customer_payments where quotation_id=any(v_quotes))
 or exists(select 1 from public.customer_advances where quotation_id=any(v_quotes))
 or exists(select 1 from public.customer_credit_notes where quotation_id=any(v_quotes))
 or exists(select 1 from public.customer_refunds where quotation_id=any(v_quotes))
 or exists(select 1 from public.case_operating_costs where quotation_id=any(v_quotes))
 or exists(select 1 from public.change_orders where quotation_id=any(v_quotes))
 or exists(select 1 from public.cash_receipt_reports where quotation_id=any(v_quotes))
 then raise exception '案件已有正式報價或歷史文件，請結案封存'; end if;
 -- Preserve existing finance and quotation authority, including delegated owners.
 if not public.current_user_is_boss_like() and
  (exists(select 1 from public.expense_reports where site_id=p_site_id)
   or exists(select 1 from public.cash_receipt_reports where site_id=p_site_id)) then
  raise exception '無權解除案件帳務關聯' using errcode='42501';
 end if;
 if cardinality(v_quotes)>0 and coalesce(public.current_user_role(),'') not in ('boss','owner','admin') then
  raise exception '無權解除案件報價關聯' using errcode='42501';
 end if;
 -- Record the original site ID/name and attendance associations before FK unlink.
 select coalesce(jsonb_agg(id order by id),'[]'::jsonb) into v_attendance from public.attendance where site_id=p_site_id;
 -- The existing temporary-location trigger clears site_name on unlink.
 -- Capture original labels before unlink; restore only the snapshot column
 -- afterwards, within this same transaction. Do not change the global trigger.
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'site_name',
  case when coalesce(site_name,'') like '%原案件已刪除%' then site_name else coalesce(nullif(btrim(site_name),''),v_site.name)||'（原案件已刪除）' end)),'[]'::jsonb)
 into v_expenses from public.expense_reports where site_id=p_site_id and organization_id=v_org;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'site_name',
  case when coalesce(site_name,'') like '%原案件已刪除%' then site_name else coalesce(nullif(btrim(site_name),''),v_site.name)||'（原案件已刪除）' end)),'[]'::jsonb)
 into v_receipts from public.cash_receipt_reports where site_id=p_site_id and organization_id=v_org;
 update public.expense_reports set site_id=null where site_id=p_site_id and organization_id=v_org;
 update public.cash_receipt_reports set site_id=null where site_id=p_site_id and organization_id=v_org;
 update public.expense_reports e set site_name=x.site_name
 from jsonb_to_recordset(v_expenses) as x(id uuid,site_name text)
 where e.id=x.id and e.organization_id=v_org;
 update public.cash_receipt_reports r set site_name=x.site_name
 from jsonb_to_recordset(v_receipts) as x(id uuid,site_name text)
 where r.id=x.id and r.organization_id=v_org;
 update public.quotations set project_id=null,deleted_at=coalesce(deleted_at,now()),
  deleted_by=case when deleted_at is null then v_actor else deleted_by end,
  delete_reason=case when deleted_at is null then '刪除工地案件' else delete_reason end
 where project_id=p_site_id and organization_id=v_org;
 delete from public.sites where id=p_site_id and organization_id=v_org;
 if not found then raise exception '案件未確認刪除'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 values(v_org,'site.delete',v_actor,v_name,'site',p_site_id::text,
 jsonb_build_object('site',to_jsonb(v_site),'attendance_ids',v_attendance,'quotation_ids',to_jsonb(v_quotes))::text,'ok');
 return p_site_id;
end $function$;

-- public.delete_site_permanently(p_site_id uuid, p_confirm_name text, p_expected_inventory jsonb)
-- Source MD5: 19b4a2f18efb5f72938d8f1474b76f35
CREATE OR REPLACE FUNCTION public.delete_site_permanently(p_site_id uuid, p_confirm_name text, p_expected_inventory jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_id uuid; v_pending bigint;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false)
 or not coalesce(public.current_user_feature_enabled('site_delete'),false)
 then raise exception '無權永久刪除案件' using errcode='42501'; end if;
 if p_confirm_name is null or p_expected_inventory is null or jsonb_typeof(p_expected_inventory)<>'object'
 or p_expected_inventory->>'site_id' is distinct from p_site_id::text then
  raise exception '請先取得完整案件預覽並確認名稱';
 end if;
 v_id:=private.purge_site_field_only_atomic(p_site_id,p_confirm_name,p_expected_inventory);
 if v_id is distinct from p_site_id then raise exception '案件未確認刪除'; end if;
 select count(*) into v_pending from private.site_purge_media_cleanup c
 where c.organization_id=v_org and c.site_id=v_id and c.confirmed_at is null;
 return jsonb_build_object('site_id',v_id,'storage_pending',v_pending);
end $function$;

-- public.delete_temporary_location_confirmed(p_id uuid, p_preview jsonb)
-- Source MD5: 07c1a31bd7013cd98dc74aa77f2b1c17
CREATE OR REPLACE FUNCTION public.delete_temporary_location_confirmed(p_id uuid, p_preview jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid(); v_current jsonb; e uuid[]; r uuid[]; a uuid[]; v_media jsonb; v_photos uuid[]; v_drafts uuid[]; v_pending integer;
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '無權刪除暫存地點' using errcode='42501'; end if;
 lock table public.expense_reports,public.cash_receipt_reports,public.employee_advances,public.receipt_payment_links,public.temporary_locations,public.photo_uploads,public.construction_reports,public.line_flow_drafts,public.line_event_leases in share row exclusive mode nowait;
 if exists(select 1 from public.line_event_leases l join public.profiles p on p.line_user_id=l.line_user_id where p.organization_id=v_org and l.expires_at>clock_timestamp()) then raise exception '團隊 LINE 操作處理中，請稍後重新確認' using errcode='55P03'; end if;
 perform 1 from public.temporary_locations where id=p_id and organization_id=v_org for update;
 if not found then raise exception '找不到暫存地點' using errcode='42501'; end if;
 v_current:=public.get_temporary_location_delete_preview(p_id);
 if p_preview is distinct from v_current then raise exception '暫存地點關聯已變更，請重新確認'; end if;
 select coalesce(array_agg(id),array[]::uuid[]) into e from public.expense_reports where temporary_location_id=p_id;
 select coalesce(array_agg(id),array[]::uuid[]) into r from public.cash_receipt_reports where temporary_location_id=p_id;
 select coalesce(array_agg(id),array[]::uuid[]) into a from public.employee_advances where temporary_location_id=p_id;
 if exists(select 1 from public.expense_reports where id=any(e) and (organization_id is distinct from v_org or site_id is not null))
 or exists(select 1 from public.cash_receipt_reports where id=any(r) and (organization_id is distinct from v_org or site_id is not null or quotation_id is not null))
 or exists(select 1 from public.employee_advances where id=any(a) and (organization_id is distinct from v_org or site_id is not null))
 or exists(select 1 from public.employee_advances x where (x.expense_report_id=any(e) and not x.id=any(a)) or (x.id=any(a) and x.expense_report_id is not null and not x.expense_report_id=any(e)))
 or exists(select 1 from public.receipt_payment_links where receipt_id=any(r))
 then raise exception '存在其他案件或帳務共用關聯，未執行刪除'; end if;
 -- Reuse the existing committed attachment cleanup protocol and manual recovery list.
 v_media:=private.temporary_location_media_plan(p_id);
 if exists(select 1 from public.sites where id=p_id) or exists(select 1 from private.site_purge_media_cleanup where site_id=p_id)
 then raise exception '清除識別碼重複，未執行刪除'; end if;
 if exists(select 1 from jsonb_array_elements(v_media->'paths') x
  where x->>'disposition' not in ('eligible','preserve_shared')
  or (x->>'invalid_org_prefix')::boolean or (x->>'missing_registration')::boolean or (x->>'deletion_in_progress')::boolean
  or jsonb_array_length(x->'photo_refs')<>1 or jsonb_array_length(x->'catalog_rows')<>1)
 then raise exception '附件關聯異常，未執行刪除'; end if;
 select coalesce(array_agg((x->>'id')::uuid),array[]::uuid[]) into v_drafts from jsonb_array_elements(v_media->'submitted_drafts') x;
 select coalesce(array_agg((p->>'id')::uuid),array[]::uuid[]) into v_photos
 from jsonb_array_elements(v_media->'paths') x cross join lateral jsonb_array_elements(x->'photo_refs') p where x->>'disposition'='eligible';
 if exists(select 1 from public.photo_uploads p where p.id=any(v_photos) and (p.organization_id is distinct from v_org or p.site_id is not null
  or (p.batch_id is not null and not exists(select 1 from public.line_flow_drafts d where d.id=any(v_drafts) and d.cash_submission_batch_id=p.batch_id and d.profile_id=p.uploaded_by))))
 or exists(select 1 from public.line_flow_drafts d join public.photo_uploads p on p.batch_id=d.cash_submission_batch_id
  where d.id=any(v_drafts) and (p.organization_id is distinct from v_org or p.uploaded_by is distinct from d.profile_id or not p.id=any(v_photos)))
 or exists(select 1 from pg_constraint k where k.contype='f' and k.confrelid='public.photo_uploads'::regclass
  and not (k.conrelid='public.construction_reports'::regclass and cardinality(k.conkey)=1 and cardinality(k.confkey)=1
   and k.conkey[1]=(select attnum from pg_attribute where attrelid=k.conrelid and attname='photo_upload_id' and not attisdropped)
   and k.confkey[1]=(select attnum from pg_attribute where attrelid=k.confrelid and attname='id' and not attisdropped)))
 then raise exception '附件批次或共用關聯異常，未執行刪除'; end if;
 insert into private.site_purge_media_cleanup(site_id,site_name,organization_id,actor_id,storage_path,object_id,object_version)
 select p_id,'暫存地點：'||(v_current->>'name'),v_org,v_actor,x->>'path',(x->'catalog_rows'->0->>'id')::uuid,x->'catalog_rows'->0->>'version'
 from jsonb_array_elements(v_media->'paths') x where x->>'disposition'='eligible';
 get diagnostics v_pending=row_count;
 delete from public.employee_advances where id=any(a) and organization_id=v_org;
 delete from public.expense_reports where id=any(e) and organization_id=v_org;
 delete from public.cash_receipt_reports where id=any(r) and organization_id=v_org;
 delete from public.photo_uploads where organization_id=v_org and id=any(v_photos);
 delete from public.line_flow_drafts where organization_id=v_org and id=any(v_drafts);
 delete from public.temporary_locations where id=p_id and organization_id=v_org;
 if not found then raise exception '暫存地點刪除未確認'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select v_org,'temporary_location.delete',v_actor,name,'temporary_location',p_id::text,(v_current||jsonb_build_object('expenseIds',e,'receiptIds',r,'advanceIds',a))::text,'ok' from public.profiles where id=v_actor and organization_id=v_org;
 if not found then raise exception '暫存地點刪除稽核失敗'; end if;
 return v_current||jsonb_build_object('storage_pending',v_pending);
end $function$;

-- public.dismiss_org_announcement(p_id uuid)
-- Source MD5: 93e6ea1d7fd9a0fa209b492b5ad6808e
CREATE OR REPLACE FUNCTION public.dismiss_org_announcement(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id();
begin
 if auth.uid() is null or v_org is null then raise exception '無權設定公告偏好' using errcode='42501'; end if;
 if not exists(select 1 from public.org_announcements where id=p_id and organization_id=v_org and withdrawn_at is null) then raise exception '公告已更新或不存在'; end if;
 insert into public.org_announcement_dismissals(announcement_id,organization_id,user_id) values(p_id,v_org,auth.uid()) on conflict do nothing;
end $function$;

-- public.enforce_attendance_same_day()
-- Source MD5: a22bbf0b80649aa3cde6d35d9e1619e2
CREATE OR REPLACE FUNCTION public.enforce_attendance_same_day()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_day_end timestamptz := public.attendance_day_end(new.clock_in_at);
begin
  if new.clock_out_at is not null and new.clock_out_at > v_day_end then
    new.clock_out_at := v_day_end;
  end if;

  if new.status = 'clocked_in'
     and (new.clock_in_at at time zone 'Asia/Taipei')::date
         < (now() at time zone 'Asia/Taipei')::date then
    new.status := 'clocked_out';
    new.clock_out_at := v_day_end;
    new.note := trim(coalesce(new.note, '') || ' [跨日自動下班]');
  end if;

  return new;
end;
$function$;

-- public.expense_reports_sync_category()
-- Source MD5: eae5568ec8b1d24ba7baf17e05602b70
CREATE OR REPLACE FUNCTION public.expense_reports_sync_category()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_category_name text;
  v_org uuid := coalesce(new.organization_id, public.current_user_org_id());
begin
  if v_org is null then raise exception '找不到所屬組織'; end if;
  if auth.uid() is not null and v_org is distinct from public.current_user_org_id() then raise exception '不得存取其他組織資料'; end if;
  new.organization_id := v_org;
  if new.expense_category_id is not null then
    select c.name
      into v_category_name
    from public.expense_categories c
    where c.id = new.expense_category_id
      and c.organization_id = v_org;

    if v_category_name is null then
      raise exception '支出分類不屬於目前組織';
    end if;

    new.item := v_category_name;
  elsif nullif(trim(new.item), '') is not null then
    select c.id, c.name
      into new.expense_category_id, v_category_name
    from public.expense_categories c
    where c.organization_id = v_org
      and lower(trim(c.name)) = lower(trim(new.item))
    limit 1;

    if v_category_name is not null then
      new.item := v_category_name;
    end if;
  end if;

  return new;
end;
$function$;

-- public.expire_line_draft_atomic(p_id uuid, p_org uuid, p_profile uuid, p_last_activity timestamp with time zone)
-- Source MD5: 8965b3202f83201ddfec8bbf8bac7c54
CREATE OR REPLACE FUNCTION public.expire_line_draft_atomic(p_id uuid, p_org uuid, p_profile uuid, p_last_activity timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_count integer;
begin
 update public.line_flow_drafts set flow_status='expired',current_step=null,draft_payload='{}'::jsonb,paused_at=null,expires_at=null,last_activity_at=now(),updated_at=now()
 where id=p_id and organization_id=p_org and profile_id=p_profile and last_activity_at=p_last_activity
 and last_activity_at<clock_timestamp()-interval '24 hours'
 and flow_status in ('collecting','awaiting_confirmation','processing','paused') and cash_submission_result is null;
 get diagnostics v_count=row_count;
 return v_count=1;
end $function$;

-- public.get_attendance_correction_delete_preview(p_id uuid)
-- Source MD5: 1473eb0c7d442853906663a0970590fe
CREATE OR REPLACE FUNCTION public.get_attendance_correction_delete_preview(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); c public.attendance_corrections%rowtype; v_name text;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可刪除補打卡' using errcode='42501'; end if;
 select * into c from public.attendance_corrections where id=p_id and organization_id=v_org;
 if not found then raise exception '找不到補打卡申請' using errcode='42501'; end if;
 select name into v_name from public.profiles where id=c.user_id and organization_id=v_org;
 if not found then raise exception '申請人組織不一致' using errcode='42501'; end if;
 return jsonb_build_object('id',p_id,'name',v_name,'clockIn',c.proposed_clock_in_at,'status',c.status,'revision',md5(to_jsonb(c)::text));
end $function$;

-- public.get_attendance_delete_preview(p_id uuid)
-- Source MD5: 6f7231e6cca504a4bc2ffc025716a4d2
CREATE OR REPLACE FUNCTION public.get_attendance_delete_preview(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); a public.attendance%rowtype; v_rows jsonb; v_day date; v_name text; v_salary jsonb;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可刪除出勤' using errcode='42501'; end if;
 select * into a from public.attendance where id=p_id and organization_id=v_org;
 if not found then raise exception '找不到出勤紀錄' using errcode='42501'; end if;
 select name into v_name from public.profiles where id=a.user_id and organization_id=v_org;
 if not found then raise exception '出勤人員組織不一致' using errcode='42501'; end if;
 if exists(select 1 from public.location_checkins l where l.attendance_id=p_id and (l.organization_id is distinct from v_org or l.user_id is distinct from a.user_id))
 or exists(select 1 from public.attendance_corrections c where c.attendance_id=p_id and (c.organization_id is distinct from v_org or c.user_id is distinct from a.user_id))
 then raise exception '出勤關聯人員不一致' using errcode='42501'; end if;
 v_day:=(a.clock_in_at at time zone 'Asia/Taipei')::date;
 select coalesce(jsonb_agg(to_jsonb(q) order by q.kind,q.id),'[]'::jsonb) into v_rows from (
 select 'location' as kind,l.id,to_jsonb(l) as payload from public.location_checkins l where l.attendance_id=p_id
 union all select 'correction',c.id,to_jsonb(c) from public.attendance_corrections c where c.attendance_id=p_id
 ) q;
 select coalesce(jsonb_agg(to_jsonb(s) order by s.id),'[]'::jsonb) into v_salary
 from public.salary_entries s where s.organization_id=v_org and s.user_id=a.user_id and s.attendance_date=v_day and s.source='attendance_daily';
 return jsonb_build_object('id',a.id,'userId',a.user_id,'name',v_name,'clockIn',a.clock_in_at,'clockOut',a.clock_out_at,
 'locationCount',(select count(*) from public.location_checkins where attendance_id=p_id),
 'correctionCount',(select count(*) from public.attendance_corrections where attendance_id=p_id),
 'dailyWageCount',jsonb_array_length(v_salary),'revision',md5(to_jsonb(a)::text||v_rows::text||v_salary::text));
end $function$;

-- public.get_billing_delete_preview(p_kind text, p_id uuid)
-- Source MD5: acf12a7610f38fb6eb1facc97903181a
CREATE OR REPLACE FUNCTION public.get_billing_delete_preview(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare s jsonb:=private.billing_delete_scope(p_kind,p_id);
begin
 return (s-'record'-'related')||jsonb_build_object('revision',md5(s::text));
end $function$;

-- public.get_construction_report_delete_preview(p_report_id uuid)
-- Source MD5: 826c61a832be54ea810efb4faea4731f
CREATE OR REPLACE FUNCTION public.get_construction_report_delete_preview(p_report_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
end $function$;

-- public.get_empty_site_delete_preview(p_site_id uuid)
-- Source MD5: 9c5c0318276f4e2e2194ae511a65301c
CREATE OR REPLACE FUNCTION public.get_empty_site_delete_preview(p_site_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_site public.sites%rowtype; v_edge record; v_exists boolean;
begin
 if auth.uid() is null or v_org is null or coalesce(public.current_user_is_boss_like(),false)
 or not coalesce(public.current_user_feature_enabled('site_delete'),false)
 or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.organization_id=v_org and coalesce(p.account_status,'active')='active')
 then raise exception '無權執行個別工地刪除' using errcode='42501'; end if;
 select * into v_site from public.sites where id=p_site_id and organization_id=v_org;
 if not found then raise exception '找不到工地或無權刪除' using errcode='42501'; end if;
 -- An empty site must not have ANY inbound FK reference, even if an
 -- installed legacy FK would silently unlink/cascade it. Return no counts.
 for v_edge in
  select n.nspname as schema_name,c.relname as table_name,ca.attname as child_col,pa.attname as parent_col,
    cardinality(k.conkey) as child_keys,cardinality(k.confkey) as parent_keys
  from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
  join pg_attribute ca on ca.attrelid=k.conrelid and ca.attnum=k.conkey[1]
  join pg_attribute pa on pa.attrelid=k.confrelid and pa.attnum=k.confkey[1]
  where k.contype='f' and k.confrelid='public.sites'::regclass
 loop
  if v_edge.schema_name<>'public' or v_edge.child_keys<>1 or v_edge.parent_keys<>1 or v_edge.parent_col<>'id' then
   raise exception '案件需由管理員確認關聯後刪除' using errcode='42501'; end if;
  execute format('select exists(select 1 from %I.%I where %I=$1)',v_edge.schema_name,v_edge.table_name,v_edge.child_col) into v_exists using p_site_id;
  if v_exists then raise exception '案件需由管理員確認關聯後刪除' using errcode='42501'; end if;
 end loop;
 if exists(select 1 from public.notices n where n.href='/sites/'||p_site_id::text or n.href like '/sites/'||p_site_id::text||'/%' or n.href like '/sites/'||p_site_id::text||'?%' or n.href like '/sites/'||p_site_id::text||'#%')
 or exists(select 1 from public.line_flow_drafts d where d.draft_payload->>'siteId'=p_site_id::text)
 or exists(select 1 from public.attendance_corrections c where c.original_site_id=p_site_id or c.effective_site_id=p_site_id)
 then raise exception '案件需由管理員確認關聯後刪除' using errcode='42501'; end if;
 return jsonb_build_object('site_id',p_site_id,'site_name',v_site.name,'limited_scope',true,
  'site_fingerprint',md5(to_jsonb(v_site)::text),'fk_paths','[]'::jsonb,
  'known_attachment_inventory',jsonb_build_object('known_distinct_paths',0,'eligible_paths',0,'shared_or_conflicting',0,'manual_review_paths',0,'catalog_missing',0),
  'attendance_salary_inventory',jsonb_build_object('shared_attendance',0),
  'shared_or_unresolved_salary_statements',0,'cross_site_finance_links',0,'exact_site_href_notices',0,
  'known_site_line_drafts',0,'salary_statements_referencing_site_entries',0,'inventory_only',true,'storage_verified',false);
end $function$;

-- public.get_field_finance_delete_preview(p_kind text, p_id uuid)
-- Source MD5: eba2587f7fd4212a91af4adba3b00d5f
CREATE OR REPLACE FUNCTION public.get_field_finance_delete_preview(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare s jsonb:=private.field_finance_delete_scope(p_kind,p_id);
begin
 return (s-'related'-'media')||jsonb_build_object('revision',md5(s::text),
 'attachmentCount',(select count(*) from jsonb_array_elements(s->'media'->'paths') x where x->>'disposition'='eligible'),
 'sharedAttachmentCount',(select count(*) from jsonb_array_elements(s->'media'->'paths') x where x->>'disposition'='preserve_shared'));
end $function$;

-- public.get_location_checkin_delete_preview(p_location_id uuid)
-- Source MD5: f9f702f54cd032f83bc5fdf231f46c37
CREATE OR REPLACE FUNCTION public.get_location_checkin_delete_preview(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_row public.location_checkins%rowtype;
begin
 if auth.uid() is null or public.current_user_org_id() is null or not coalesce(public.current_user_is_boss_like(),false)
 then raise exception '無權刪除施工地點紀錄' using errcode='42501'; end if;
 select * into v_row from public.location_checkins where id=p_location_id and organization_id=public.current_user_org_id();
 if not found then raise exception '找不到地點紀錄或無權操作' using errcode='42501'; end if;
 return jsonb_build_object('id',v_row.id,'userId',v_row.user_id,'attendanceId',v_row.attendance_id,
 'siteId',v_row.site_id,'recordedAt',v_row.recorded_at,'source',v_row.source,'revision',md5(to_jsonb(v_row)::text));
end $function$;

-- public.get_quote_delete_preview(p_id uuid)
-- Source MD5: fc681e20be93fdf1913fd1d59f368b29
CREATE OR REPLACE FUNCTION public.get_quote_delete_preview(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare s jsonb:=private.quote_delete_scope(p_id);
begin
 return (s-'record'-'related')||jsonb_build_object('revision',md5(s::text),
 'relatedCount',jsonb_array_length(s->'related'));
end $function$;

-- public.get_quote_version_delete_preview(p_id uuid)
-- Source MD5: fea77314f0d259d4b99a290bbe9d9d13
CREATE OR REPLACE FUNCTION public.get_quote_version_delete_preview(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v public.quotation_versions%rowtype; q public.quotations%rowtype;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) or not coalesce(public.current_user_feature_enabled('quotes'),false)
 then raise exception '無權永久刪除報價版本' using errcode='42501'; end if;
 select * into v from public.quotation_versions where id=p_id and organization_id=v_org;
 if not found then raise exception '找不到報價版本' using errcode='42501'; end if;
 select * into q from public.quotations where id=v.quotation_id and organization_id=v_org;
 if not found or not exists(select 1 from public.sites where id=q.project_id and organization_id=v_org) then raise exception '報價案件關聯不一致'; end if;
 return jsonb_build_object('id',v.id,'quotationId',q.id,'siteId',q.project_id,'version',v.version_no,'description',q.title,'revision',md5(to_jsonb(v)::text));
end $function$;

-- public.get_salary_delete_preview(p_kind text, p_id uuid)
-- Source MD5: 6778267ba5d776a5f952043a6f2fad77
CREATE OR REPLACE FUNCTION public.get_salary_delete_preview(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_row jsonb; v_refs jsonb:='[]'; v_corrections jsonb:='[]'; v_employee uuid; v_name text;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可刪除薪資' using errcode='42501'; end if;
 case p_kind
 when 'setting' then
  select to_jsonb(s),s.user_id into v_row,v_employee from public.employee_pay_settings s where id=p_id and organization_id=v_org;
  select coalesce(jsonb_agg(to_jsonb(s) order by s.effective_from,s.id),'[]') into v_refs from public.employee_pay_settings s where s.organization_id=v_org and s.user_id=v_employee and s.id<>p_id;
 when 'entry' then
  select to_jsonb(e),e.user_id into v_row,v_employee from public.salary_entries e where id=p_id and organization_id=v_org;
  if exists(select 1 from public.salary_entry_corrections c where c.salary_entry_id=p_id and c.organization_id is distinct from v_org) then raise exception '薪資更正關聯組織不一致' using errcode='42501'; end if;
  select coalesce(jsonb_agg(to_jsonb(c) order by c.id),'[]') into v_corrections from public.salary_entry_corrections c where c.salary_entry_id=p_id and c.organization_id=v_org;
  select coalesce(jsonb_agg(to_jsonb(s) order by s.id),'[]') into v_refs from public.salary_statements s
   where s.organization_id=v_org and s.employee_id=v_employee and exists(select 1 from jsonb_array_elements(s.entries) x where x->>'id'=p_id::text);
 when 'payment' then
  select to_jsonb(p),p.employee_id into v_row,v_employee from public.salary_payments p where id=p_id and organization_id=v_org;
  select coalesce(jsonb_agg(to_jsonb(s) order by s.id),'[]') into v_refs from public.salary_statements s
   where s.organization_id=v_org and s.employee_id=v_employee and exists(select 1 from jsonb_array_elements(s.payments) x where x->>'id'=p_id::text);
 when 'statement' then
  select to_jsonb(s),s.employee_id into v_row,v_employee from public.salary_statements s where id=p_id and organization_id=v_org;
 when 'correction' then
  select to_jsonb(c),e.user_id into v_row,v_employee from public.salary_entry_corrections c join public.salary_entries e on e.id=c.salary_entry_id and e.organization_id=c.organization_id
  where c.id=p_id and c.organization_id=v_org;
 else raise exception '薪資刪除類型無效';
 end case;
 if v_row is null then raise exception '找不到薪資資料' using errcode='42501'; end if;
 select name into v_name from public.profiles where id=v_employee and organization_id=v_org;
 if not found then raise exception '薪資人員組織不一致' using errcode='42501'; end if;
 return jsonb_build_object('id',p_id,'kind',p_kind,'name',v_name,
 'description',case p_kind when 'setting' then (v_row->>'effective_from')||' · '||case v_row->>'pay_type' when 'daily' then '日薪' when 'monthly' then '月薪' else '時薪' end when 'entry' then v_row->>'title' when 'payment' then v_row->>'paid_on' when 'statement' then (v_row->>'period_year')||'/'||(v_row->>'period_month')||' V'||(v_row->>'version') else v_row->>'reason' end,
 'amount',case when p_kind='setting' then v_row->'base_amount' else v_row->'amount' end,'status',v_row->>'status','correctionCount',jsonb_array_length(v_corrections),'statementCount',case when p_kind='setting' then 0 else jsonb_array_length(v_refs) end,
 'revision',md5(v_row::text||v_refs::text||v_corrections::text));
end $function$;

-- public.get_site_history_counts(p_site uuid)
-- Source MD5: 428567a4b6673babab364af37401795a
CREATE OR REPLACE FUNCTION public.get_site_history_counts(p_site uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r record; n bigint; result jsonb:='{}';
begin
 if auth.uid() is null or not public.current_user_feature_enabled('site_delete') then raise exception '無權檢查案件刪除'; end if;
 if not exists(select 1 from public.sites where id=p_site and organization_id=public.current_user_org_id()) then raise exception '找不到案件'; end if;
 for r in
  select ns.nspname as schema_name,c.relname as table_name,a.attname as column_name
  from pg_constraint k join pg_class c on c.oid=k.conrelid
  join pg_namespace ns on ns.oid=c.relnamespace
  join pg_attribute a on a.attrelid=c.oid and a.attnum=k.conkey[1]
  where k.contype='f' and k.confrelid='public.sites'::regclass and ns.nspname='public'
   and cardinality(k.conkey)=1 and c.relname <> 'site_members'
 loop
  execute format('select count(*) from %I.%I where %I=$1',r.schema_name,r.table_name,r.column_name) into n using p_site;
  result:=result || jsonb_build_object(r.table_name||'.'||r.column_name,n);
 end loop;
 return result;
end; $function$;

-- public.get_site_purge_cleanup(p_site_id uuid)
-- Source MD5: 6631ae722e7109f6b11ad419a631f5af
CREATE OR REPLACE FUNCTION public.get_site_purge_cleanup(p_site_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_rows jsonb;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false)
 or not coalesce(public.current_user_feature_enabled('site_delete'),false)
 or not exists(select 1 from private.site_purge_media_cleanup c where c.site_id=p_site_id and c.organization_id=v_org)
 then raise exception '找不到附件清除紀錄或無權操作' using errcode='42501'; end if;
 if exists(select 1 from private.site_purge_media_cleanup c join storage.objects o on o.bucket_id='site-photos' and o.name=c.storage_path
  where c.site_id=p_site_id and c.organization_id=v_org and c.confirmed_at is null
   and not public.site_purge_cleanup_allowed(c.storage_path))
 then raise exception '附件已變更或重新引用，請人工確認'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('storage_path',c.storage_path,'object_exists',
  exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=c.storage_path))
  order by c.storage_path),'[]'::jsonb) into v_rows
 from private.site_purge_media_cleanup c where c.site_id=p_site_id and c.organization_id=v_org and c.confirmed_at is null;
 return v_rows;
end $function$;

-- public.get_site_purge_inventory(p_site_id uuid)
-- Source MD5: 2b1e9335bf50c1c026f0220e012ff13f
CREATE OR REPLACE FUNCTION public.get_site_purge_inventory(p_site_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
 v_org uuid := public.current_user_org_id();
 v_name text;
 v_edge record;
 v_count bigint;
 v_cross bigint;
 v_paths jsonb := '[]'::jsonb;
 v_notices bigint;
 v_statements bigint;
 v_shared_statements bigint;
 v_media jsonb;
 v_media_plan jsonb;
 v_cross_finance bigint;
 v_drafts bigint;
 v_other_href bigint;
 v_field_fingerprint text;
 v_location_fingerprint text;
 v_finance_fingerprint text;
 v_finance_review jsonb;
 v_attendance_salary jsonb;
 v_attendance_salary_fingerprint text;
begin
 -- Counts may include sensitive finance and salary information. An individual
 -- site_delete grant alone does not authorize disclosure of those counts.
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false)
 or not coalesce(public.current_user_feature_enabled('site_delete'),false) then
  raise exception '僅管理員可查閱完整案件關聯' using errcode='42501';
 end if;
 select name into v_name from public.sites where id=p_site_id and organization_id=v_org;
 if not found then raise exception '找不到工地或無權查閱' using errcode='42501'; end if;

 -- Enumerate actual single-column FK paths, not user-supplied SQL. Only public
 -- relations, up to four hops, with cycle prevention. Counts are per path:
 -- the same row may appear through multiple paths and must NOT be summed.
 for v_edge in
 with recursive edges as (
  select c.confrelid as parent,c.conrelid as child,
   pn.nspname as parent_schema,pc.relname as parent_name,
   cn.nspname as child_schema,cc.relname as child_name,
   pa.attname as parent_col,ca.attname as child_col,c.confdeltype as action,
   exists(select 1 from pg_attribute a where a.attrelid=c.conrelid and a.attname='organization_id' and not a.attisdropped) as has_org
  from pg_constraint c
  join pg_class pc on pc.oid=c.confrelid join pg_namespace pn on pn.oid=pc.relnamespace
  join pg_class cc on cc.oid=c.conrelid join pg_namespace cn on cn.oid=cc.relnamespace
  join pg_attribute pa on pa.attrelid=c.confrelid and pa.attnum=c.confkey[1]
  join pg_attribute ca on ca.attrelid=c.conrelid and ca.attnum=c.conkey[1]
  where c.contype='f' and cardinality(c.conkey)=1 and cardinality(c.confkey)=1
   and pn.nspname='public' and cn.nspname='public'
 ), paths as (
  select e.child as last_rel,1 as depth,array[e.parent,e.child] as visited,
   format('%I.%I',e.child_name,e.child_col) as path,
   format(' from public.sites r0 join %I.%I r1 on r1.%I=r0.%I',e.child_schema,e.child_name,e.child_col,e.parent_col) as joins,
   case when e.has_org then 'r1.organization_id is distinct from $2' else 'false' end as cross_check,
   e.action
  from edges e where e.parent='public.sites'::regclass
  union all
  select e.child,p.depth+1,p.visited||e.child,
   p.path||' -> '||format('%I.%I',e.child_name,e.child_col),
   p.joins||format(' join %I.%I r%s on r%s.%I=r%s.%I',e.child_schema,e.child_name,p.depth+1,p.depth+1,e.child_col,p.depth,e.parent_col),
   p.cross_check||case when e.has_org then format(' or r%s.organization_id is distinct from $2',p.depth+1) else '' end,
   e.action
  from paths p join edges e on e.parent=p.last_rel
  where p.depth<4 and not e.child=any(p.visited)
 )
 select * from paths order by depth,path
 loop
  execute 'select count(*), count(*) filter (where ('||v_edge.cross_check||'))'||v_edge.joins||' where r0.id=$1 and r0.organization_id=$2'
   into v_count,v_cross using p_site_id,v_org;
  if v_cross>0 then raise exception '案件關聯資料組織不一致，請人工核對' using errcode='42501'; end if;
  v_paths:=v_paths||jsonb_build_array(jsonb_build_object('path',v_edge.path,'depth',v_edge.depth,'count',v_count,'fk_action',v_edge.action));
 end loop;

 -- These references are not FKs. Exact href and salary-entry ID only.
 select count(*) into v_notices from public.notices
 where organization_id=v_org and href='/sites/'||p_site_id::text;
 select count(*) into v_statements from public.salary_statements s
 where s.organization_id=v_org and exists(
  select 1 from public.salary_entries e
  where e.organization_id=v_org and e.site_id=p_site_id
  and exists(select 1 from jsonb_array_elements(s.entries) x where x->>'id'=e.id::text)
 );

 -- A statement containing any entry not positively matched to this site
 -- (including an absent historical ID) is shared or unresolved, not exclusive.
 select count(*) into v_shared_statements from public.salary_statements s
 where s.organization_id=v_org
 and exists(select 1 from jsonb_array_elements(s.entries) x join public.salary_entries e
   on e.id::text=x->>'id' and e.organization_id=v_org where e.site_id=p_site_id)
 and exists(select 1 from jsonb_array_elements(s.entries) x where not exists(
   select 1 from public.salary_entries e where e.id::text=x->>'id' and e.organization_id=v_org and e.site_id=p_site_id));

 -- Detect legacy links that cross the selected site boundary in either
 -- direction. These counts are not authorization to alter the other side.
 select count(*) into v_cross_finance from (
  select a.id from public.payment_allocations a
   join public.customer_payments p on p.id=a.payment_id
   join public.quotations q1 on q1.id=p.quotation_id
   join public.billing_documents b on b.id=a.billing_document_id
   join public.quotations q2 on q2.id=b.quotation_id
   where coalesce(q1.project_id=p_site_id,false) is distinct from coalesce(q2.project_id=p_site_id,false)
     and (q1.project_id=p_site_id or q2.project_id=p_site_id)
  union all
  select a.id from public.advance_applications a
   join public.customer_advances p on p.id=a.advance_id
   join public.quotations q1 on q1.id=p.quotation_id
   join public.billing_documents b on b.id=a.billing_document_id
   join public.quotations q2 on q2.id=b.quotation_id
   where coalesce(q1.project_id=p_site_id,false) is distinct from coalesce(q2.project_id=p_site_id,false)
     and (q1.project_id=p_site_id or q2.project_id=p_site_id)
  union all
  select r.id from public.customer_refunds r join public.customer_payments p on p.id=r.payment_id
   join public.quotations q1 on q1.id=p.quotation_id join public.quotations q2 on q2.id=r.quotation_id
   where coalesce(q1.project_id=p_site_id,false) is distinct from coalesce(q2.project_id=p_site_id,false)
     and (q1.project_id=p_site_id or q2.project_id=p_site_id)
  union all
  select l.receipt_id from public.receipt_payment_links l
   join public.cash_receipt_reports r on r.id=l.receipt_id
   left join public.quotations qr on qr.id=r.quotation_id
   join public.customer_payments p on p.id=l.payment_id
   join public.quotations qp on qp.id=p.quotation_id
   where coalesce(r.site_id=p_site_id or qr.project_id=p_site_id,false) is distinct from coalesce(qp.project_id=p_site_id,false)
     and (r.site_id=p_site_id or qr.project_id=p_site_id or qp.project_id=p_site_id)
  union all
  select c.id from public.customer_credit_notes c
   join public.billing_documents b on b.id=c.billing_document_id
   join public.quotations q1 on q1.id=c.quotation_id
   join public.quotations q2 on q2.id=b.quotation_id
   where coalesce(q1.project_id=p_site_id,false) is distinct from coalesce(q2.project_id=p_site_id,false)
  union all
  select b.id from public.billing_documents b
   join public.billing_milestones s on s.id=b.milestone_id
   join public.quotations q1 on q1.id=b.quotation_id
   join public.quotations q2 on q2.id=s.quotation_id
   where coalesce(q1.project_id=p_site_id,false) is distinct from coalesce(q2.project_id=p_site_id,false)
  union all
  select a.id from public.employee_advances a
   join public.expense_reports e on e.id=a.expense_report_id
   where coalesce(a.site_id=p_site_id,false) is distinct from coalesce(e.site_id=p_site_id,false)
  union all
  select r.id from public.cash_receipt_reports r join public.quotations q on q.id=r.quotation_id
   where (r.site_id=p_site_id or q.project_id=p_site_id)
   and r.site_id is not null and r.site_id is distinct from q.project_id
 ) cross_links;
 select count(*) into v_drafts from public.line_flow_drafts d
 where d.organization_id=v_org and d.draft_payload->>'siteId'=p_site_id::text;
 select count(*) into v_other_href from public.notices
 where organization_id=v_org and (href like '/sites/'||p_site_id::text||'?%'
   or href like '/sites/'||p_site_id::text||'#%' or href like '/sites/'||p_site_id::text||'/%');

 -- Enumerate known attachment references, not just the gallery's site_id.
 -- Include every submitted LINE batch photo matched to an actual business ID.
 -- Distinct paths are counted once. No path is exposed to the caller.
 v_media_plan:=private.site_purge_media_plan(p_site_id);
 select jsonb_build_object('known_distinct_paths',count(*),
  'catalog_present',count(*) filter(where (x->>'catalog_present')::boolean),
  'catalog_missing',count(*) filter(where not (x->>'catalog_present')::boolean),
  'invalid_org_prefix',count(*) filter(where (x->>'invalid_org_prefix')::boolean),
  'shared_or_conflicting',count(*) filter(where (x->>'shared_or_conflicting')::boolean),
  'eligible_paths',count(*) filter(where x->>'disposition'='eligible'),
  'manual_review_paths',count(*) filter(where x->>'disposition'='manual_review'),
  'missing_registration',count(*) filter(where (x->>'missing_registration')::boolean),
  'deletion_in_progress',count(*) filter(where (x->>'deletion_in_progress')::boolean),
  'submitted_line_batches',(v_media_plan->>'submitted_line_batches')::bigint,
  'submitted_drafts',jsonb_array_length(v_media_plan->'submitted_drafts'),
  'eligible_active_drafts',jsonb_array_length(v_media_plan->'active_drafts'),
  'scope_fingerprint',md5(v_media_plan::text))
 into v_media from jsonb_array_elements(v_media_plan->'paths') x;

 -- Fingerprint only the supported field-row identities; it is a stale-plan
 -- detector, not an authorization credential or full deletion plan.
 select md5(coalesce(jsonb_agg(to_jsonb(x) order by x.kind,x.id),'[]'::jsonb)::text)
 into v_field_fingerprint from (
  select 'member' as kind,user_id as id from public.site_members where site_id=p_site_id
  union all select 'defect',id from public.site_defects where site_id=p_site_id
  union all select 'log',id from public.daily_logs where site_id=p_site_id
  union all select 'log_version',v.id from public.daily_log_versions v join public.daily_logs l on l.id=v.daily_log_id where l.site_id=p_site_id
  union all select 'report',id from public.construction_reports where site_id=p_site_id
  union all select 'location',id from public.location_checkins where site_id=p_site_id
  union all select 'notice',id from public.notices where organization_id=v_org and href='/sites/'||p_site_id::text
 ) x;

 -- Active temporary accounting locations only.
 with z as (select * from public.temporary_locations where merged_into_site_id=p_site_id),
 rows as (
  select 'merged_location' as kind,id,to_jsonb(z) as payload from z
  union all select 'location_expense',e.id,to_jsonb(e) from public.expense_reports e join z on z.id=e.temporary_location_id
  union all select 'location_receipt',e.id,to_jsonb(e) from public.cash_receipt_reports e join z on z.id=e.temporary_location_id
  union all select 'location_advance',e.id,to_jsonb(e) from public.employee_advances e join z on z.id=e.temporary_location_id
 )
 select md5(coalesce(jsonb_agg(to_jsonb(rows) order by kind,id),'[]'::jsonb)::text)
 into v_location_fingerprint from rows;
 -- Finance scope fingerprint covers formal records as well as drafts. It
 -- detects stale review content but grants no clearance to delete history.
 with q as (select * from public.quotations where organization_id=v_org and project_id=p_site_id),
 d as (select b.* from public.billing_documents b join q on q.id=b.quotation_id),
 co as (select c.* from public.change_orders c join q on q.id=c.quotation_id),
 rows as (
  select 'quotation' as kind,id,to_jsonb(q) as payload from q
  union all select 'quote_item',i.id,to_jsonb(i) from public.quotation_items i join q on q.id=i.quotation_id
  union all select 'billing_milestone',i.id,to_jsonb(i) from public.billing_milestones i join q on q.id=i.quotation_id
  union all select 'billing_document',id,to_jsonb(d) from d
  union all select 'billing_item',i.id,to_jsonb(i) from public.billing_document_items i join d on d.id=i.billing_document_id
  union all select 'change_order',id,to_jsonb(co) from co
  union all select 'change_order_item',i.id,to_jsonb(i) from public.change_order_items i join co on co.id=i.change_order_id
  union all select 'expense',e.id,to_jsonb(e) from public.expense_reports e where e.site_id=p_site_id
  union all select 'receipt',r.id,to_jsonb(r) from public.cash_receipt_reports r where r.site_id=p_site_id or exists(select 1 from q where q.id=r.quotation_id)
  union all select 'advance',a.id,to_jsonb(a) from public.employee_advances a where a.site_id=p_site_id
    or exists(select 1 from public.expense_reports e where e.id=a.expense_report_id and e.site_id=p_site_id)
  union all select 'quote_version',v.id,to_jsonb(v) from public.quotation_versions v join q on q.id=v.quotation_id
  union all select 'customer_payment',p.id,to_jsonb(p) from public.customer_payments p join q on q.id=p.quotation_id
  union all select 'payment_allocation',a.id,to_jsonb(a) from public.payment_allocations a
    where exists(select 1 from d where d.id=a.billing_document_id)
    or exists(select 1 from public.customer_payments p join q on q.id=p.quotation_id where p.id=a.payment_id)
  union all select 'customer_advance',p.id,to_jsonb(p) from public.customer_advances p join q on q.id=p.quotation_id
  union all select 'advance_application',a.id,to_jsonb(a) from public.advance_applications a
    where exists(select 1 from d where d.id=a.billing_document_id)
    or exists(select 1 from public.customer_advances p join q on q.id=p.quotation_id where p.id=a.advance_id)
  union all select 'customer_refund',p.id,to_jsonb(p) from public.customer_refunds p
    where exists(select 1 from q where q.id=p.quotation_id)
    or exists(select 1 from public.customer_payments cp join q on q.id=cp.quotation_id where cp.id=p.payment_id)
  union all select 'credit_note',p.id,to_jsonb(p) from public.customer_credit_notes p
    where exists(select 1 from q where q.id=p.quotation_id) or exists(select 1 from d where d.id=p.billing_document_id)
  union all select 'operating_cost',p.id,to_jsonb(p) from public.case_operating_costs p join q on q.id=p.quotation_id
  union all select 'receipt_payment_link',l.receipt_id,to_jsonb(l) from public.receipt_payment_links l
    where exists(select 1 from public.cash_receipt_reports r where r.id=l.receipt_id and
      (r.site_id=p_site_id or exists(select 1 from q where q.id=r.quotation_id)))
    or exists(select 1 from public.customer_payments p join q on q.id=p.quotation_id where p.id=l.payment_id)
 )
 select md5(coalesce(jsonb_agg(to_jsonb(rows) order by kind,id),'[]'::jsonb)::text) into v_finance_fingerprint from rows;
 -- Formal transactions require a separate retention decision. Count them
 -- instead of treating issued/void/accepted status as blanket legal proof.
 select jsonb_build_object(
  'formal_quotes',(select count(*) from public.quotations q where q.project_id=p_site_id and
    (q.status::text<>'draft' or q.workflow_status is distinct from 'editing' or q.frozen or q.current_version<>0 or q.last_exported_at is not null or q.published_at is not null)),
  'quote_versions',(select count(*) from public.quotation_versions v join public.quotations q on q.id=v.quotation_id where q.project_id=p_site_id),
  'issued_or_void_billing',(select count(*) from public.billing_documents b join public.quotations q on q.id=b.quotation_id where q.project_id=p_site_id and b.status in ('issued','void')),
  'payments',(select count(*) from public.customer_payments p join public.quotations q on q.id=p.quotation_id where q.project_id=p_site_id),
  'customer_advances',(select count(*) from public.customer_advances p join public.quotations q on q.id=p.quotation_id where q.project_id=p_site_id),
  'refunds',(select count(*) from public.customer_refunds p join public.quotations q on q.id=p.quotation_id where q.project_id=p_site_id),
  'credit_notes',(select count(*) from public.customer_credit_notes p join public.quotations q on q.id=p.quotation_id where q.project_id=p_site_id),
  'operating_costs',(select count(*) from public.case_operating_costs p join public.quotations q on q.id=p.quotation_id where q.project_id=p_site_id),
  'payment_allocations',(select count(*) from public.payment_allocations a join public.customer_payments p on p.id=a.payment_id join public.quotations q on q.id=p.quotation_id where q.project_id=p_site_id),
  'advance_applications',(select count(*) from public.advance_applications a join public.customer_advances p on p.id=a.advance_id join public.quotations q on q.id=p.quotation_id where q.project_id=p_site_id),
  'receipt_payment_links',(select count(*) from public.receipt_payment_links l join public.customer_payments p on p.id=l.payment_id join public.quotations q on q.id=p.quotation_id where q.project_id=p_site_id),
  'reviewed_expenses',(select count(*) from public.expense_reports where site_id=p_site_id and (status<>'pending_review' or reviewed_at is not null or reviewed_by is not null)),
  'reviewed_receipts',(select count(*) from public.cash_receipt_reports r where (r.site_id=p_site_id or exists(select 1 from public.quotations q where q.id=r.quotation_id and q.project_id=p_site_id)) and (r.status<>'pending_confirm' or r.site_sequence_no is not null or r.confirmed_at is not null or r.confirmed_by is not null)),
  'settlement_advances',(select count(*) from public.employee_advances where site_id=p_site_id and (status<>'open' or expense_report_id is not null or settled_at is not null or settled_by is not null))
 ) into v_finance_review;
 -- Attendance assignments are mutable; linked location and correction
 -- histories can expose another site. Never infer ownership from a label.
 with a as (select * from public.attendance where site_id=p_site_id),
 c as (select * from public.attendance_corrections c where c.attendance_id in (select id from a)
  or c.proposed_site_id=p_site_id or c.original_site_id=p_site_id or c.effective_site_id=p_site_id),
 e as (select * from public.salary_entries where site_id=p_site_id),
 s as (select * from public.salary_statements s where exists(select 1 from jsonb_array_elements(s.entries) x join e on e.id::text=x->>'id')),
 rows as (
  select 'attendance' as kind,id,to_jsonb(a) as payload from a
  union all select 'correction',id,to_jsonb(c) from c
  union all select 'location',l.id,to_jsonb(l) from public.location_checkins l where l.site_id=p_site_id or l.attendance_id in(select id from a)
  union all select 'salary_entry',id,to_jsonb(e) from e
  union all select 'salary_correction',r.id,to_jsonb(r) from public.salary_entry_corrections r where r.salary_entry_id in(select id from e)
  union all select 'salary_statement',id,to_jsonb(s) from s
  union all select 'salary_payment',p.id,to_jsonb(p) from public.salary_payments p where exists(select 1 from e where e.user_id=p.employee_id and e.organization_id=p.organization_id and e.period_year=p.settlement_year and e.period_month=p.settlement_month)
 )
 select md5(coalesce(jsonb_agg(to_jsonb(rows) order by kind,id),'[]'::jsonb)::text) into v_attendance_salary_fingerprint from rows;
 if exists(select 1 from public.attendance_corrections c where (c.original_site_id=p_site_id or c.effective_site_id=p_site_id) and c.organization_id is distinct from v_org) then
  raise exception '案件關聯資料組織不一致，請人工核對' using errcode='42501';
 end if;
 select jsonb_build_object(
  'attendance',(select count(*) from public.attendance where site_id=p_site_id),
  'corrections',(select count(*) from public.attendance_corrections c where c.proposed_site_id=p_site_id or c.original_site_id=p_site_id or c.effective_site_id=p_site_id or exists(select 1 from public.attendance a where a.id=c.attendance_id and a.site_id=p_site_id)),
  'shared_attendance',(select count(*) from public.attendance a where a.site_id=p_site_id and
   (exists(select 1 from public.location_checkins l where l.attendance_id=a.id and l.site_id is distinct from p_site_id)
   or exists(select 1 from public.attendance_corrections c where c.attendance_id=a.id and
     ((c.proposed_site_id is not null and c.proposed_site_id<>p_site_id) or (c.original_site_id is not null and c.original_site_id<>p_site_id) or (c.effective_site_id is not null and c.effective_site_id<>p_site_id))))),
  'salary_entries',(select count(*) from public.salary_entries where site_id=p_site_id),
  'salary_payments_in_affected_periods',(select count(*) from public.salary_payments p where exists(select 1 from public.salary_entries e where e.site_id=p_site_id and e.organization_id=p.organization_id and e.user_id=p.employee_id and e.period_year=p.settlement_year and e.period_month=p.settlement_month))
 ) into v_attendance_salary;
 return jsonb_build_object('site_id',p_site_id,'site_name',v_name,
  'attendance_salary_inventory',v_attendance_salary,'attendance_salary_fingerprint',v_attendance_salary_fingerprint,
  'finance_scope_fingerprint',v_finance_fingerprint,'finance_retention_review_counts',v_finance_review,
  'known_attachment_inventory',v_media,'cross_site_finance_links',v_cross_finance,
  'shared_or_unresolved_salary_statements',v_shared_statements,
  'known_site_line_drafts',v_drafts,'other_site_href_notices',v_other_href,
  'field_scope_fingerprint',v_field_fingerprint,'location_scope_fingerprint',v_location_fingerprint,
  'fk_paths',v_paths,'exact_site_href_notices',v_notices,
  'salary_statements_referencing_site_entries',v_statements,
  'max_fk_depth',3,'inventory_only',true,'storage_verified',false);
end $function$;

-- public.get_temporary_location_delete_preview(p_id uuid)
-- Source MD5: 38478c0962d6e2603db148620fe3c902
CREATE OR REPLACE FUNCTION public.get_temporary_location_delete_preview(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare z public.temporary_locations%rowtype; v_rows jsonb; v_media jsonb; v_org uuid:=public.current_user_org_id();
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '無權刪除暫存地點' using errcode='42501'; end if;
 select * into z from public.temporary_locations where id=p_id and organization_id=v_org;
 if not found then raise exception '找不到暫存地點' using errcode='42501'; end if;
 v_media:=private.temporary_location_media_plan(p_id);
 with rows as (
 select 'expense' as kind,id,to_jsonb(e) as payload from public.expense_reports e where temporary_location_id=p_id
 union all select 'receipt',id,to_jsonb(r) from public.cash_receipt_reports r where temporary_location_id=p_id
 union all select 'advance',id,to_jsonb(a) from public.employee_advances a where temporary_location_id=p_id
 )
 select coalesce(jsonb_agg(to_jsonb(rows) order by kind,id),'[]'::jsonb) into v_rows from rows;
 return jsonb_build_object('id',z.id,'name',z.name,'expenseCount',(select count(*) from public.expense_reports where temporary_location_id=p_id),
 'receiptCount',(select count(*) from public.cash_receipt_reports where temporary_location_id=p_id),
 'advanceCount',(select count(*) from public.employee_advances where temporary_location_id=p_id),
 'attachmentCount',jsonb_array_length(v_media->'paths'),'revision',md5(to_jsonb(z)::text||v_rows::text||v_media::text));
end $function$;

-- public.guard_attendance_correction_operation()
-- Source MD5: 466e5532d79e7001b7d571ec4c3142e0
CREATE OR REPLACE FUNCTION public.guard_attendance_correction_operation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 if new.client_operation_id is distinct from old.client_operation_id
 or new.organization_id is distinct from old.organization_id
 or new.user_id is distinct from old.user_id then
  raise exception '補打卡申請識別不可修改';
 end if;
 return new;
end $function$;

-- public.guard_audit_profile_update()
-- Source MD5: a8c90845a97d149b02ff5f50732411c3
CREATE OR REPLACE FUNCTION public.guard_audit_profile_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_name text; v_changed text[];
begin
 if current_user<>'authenticated' then return new; end if;
 if new.account_status is distinct from old.account_status and not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可停用帳號' using errcode='42501'; end if;
 if old.hired_at is not null and new.hired_at is distinct from old.hired_at and not coalesce(public.current_user_is_boss_like(),false) then raise exception '到職日已鎖定，僅管理員可修改' using errcode='42501'; end if;
 select array_agg(k order by k) into v_changed from jsonb_object_keys(to_jsonb(new)) k
 where k in ('name','nickname','birth_date','job_title','profile_notes','hired_at','account_status') and (to_jsonb(new)->k) is distinct from (to_jsonb(old)->k);
 if v_changed is null then return new; end if;
 select name into v_name from public.profiles where id=auth.uid() and organization_id=new.organization_id;
 if not found then raise exception '無權修改個人資料' using errcode='42501'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(new.organization_id,'permission.update',auth.uid(),v_name,'profile',new.id::text,
 jsonb_build_object('account_status',old.account_status)::text,
 jsonb_build_object('changed_fields',v_changed,'account_status',new.account_status)::text,'ok');
 return new;
end $function$;

-- public.guard_billing_allocation_target()
-- Source MD5: ea2c328d12162ffa020ed35acfdb5e73
CREATE OR REPLACE FUNCTION public.guard_billing_allocation_target()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare d public.billing_documents%rowtype;
begin
 select * into d from public.billing_documents where id=new.billing_document_id for update;
 if not found or d.organization_id is distinct from new.organization_id or d.status is distinct from 'issued' then
  raise exception '僅正式且未作廢的請款文件可分配收款';
 end if;
 return new;
end $function$;

-- public.guard_direct_attendance_site_change()
-- Source MD5: 37af746804d8f9f4a324f6254770bdbf
CREATE OR REPLACE FUNCTION public.guard_direct_attendance_site_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 if current_user='authenticated' and new.site_id is distinct from old.site_id then
  raise exception '工地指派必須使用正式交易' using errcode='42501';
 end if;
 return new;
end $function$;
