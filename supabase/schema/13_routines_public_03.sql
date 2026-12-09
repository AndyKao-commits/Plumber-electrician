-- Current production routine definitions; schema reference only.
-- NOT a migration; not safe to execute directly. Ownership and ACL are recorded separately.
-- Captured 2026-12-09. No business rows or credentials exported.

-- public.guard_direct_salary_correction()
-- Source MD5: a049e0b10bec03000107c569ed0c971c
CREATE OR REPLACE FUNCTION public.guard_direct_salary_correction()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 if current_user='authenticated' and old.status in ('confirmed','paid') and
 (new.amount is distinct from old.amount or new.title is distinct from old.title or new.note is distinct from old.note) then
 raise exception '已確認薪資必須使用正式更正交易' using errcode='42501'; end if;
 return new;
end $function$;

-- public.guard_finance_attachment_delete_intent()
-- Source MD5: e623d16fa285f9638ebf798ec232b8ca
CREATE OR REPLACE FUNCTION public.guard_finance_attachment_delete_intent()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
end $function$;

-- public.guard_linked_receipt_payment()
-- Source MD5: fa7eb807ede16774a97682e2c3d9379c
CREATE OR REPLACE FUNCTION public.guard_linked_receipt_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_link public.receipt_payment_links%rowtype;
begin
 if tg_table_name='cash_receipt_reports' then
  select * into v_link from public.receipt_payment_links where receipt_id=old.id;
  if not found then
   if tg_op='DELETE' then return old; end if;
   return new;
  end if;
  if tg_op='DELETE' then raise exception '已關聯收款不得刪除'; end if;
  if private.receipt_payment_void_active(old.id,v_link.payment_id)
     and old.status='confirmed' and new.status='cancelled'
     and (to_jsonb(new)-'status')=(to_jsonb(old)-'status') then return new; end if;
  if new.status is distinct from old.status or new.amount is distinct from old.amount
     or new.quotation_id is distinct from old.quotation_id or new.organization_id is distinct from old.organization_id
     or new.received_on is distinct from old.received_on or new.site_id is distinct from old.site_id
     or new.id is distinct from old.id then raise exception '已關聯收款須由整合流程更正或作廢'; end if;
 else
  select * into v_link from public.receipt_payment_links where payment_id=old.id;
  if not found then
   if tg_op='DELETE' then return old; end if;
   return new;
  end if;
  if tg_op='DELETE' then raise exception '已關聯款項不得刪除'; end if;
  if private.receipt_payment_void_active(v_link.receipt_id,old.id)
     and old.status='confirmed' and new.status='void'
     and (to_jsonb(new)-'status')=(to_jsonb(old)-'status') then return new; end if;
  if new.status is distinct from old.status or new.amount is distinct from old.amount
     or new.quotation_id is distinct from old.quotation_id or new.organization_id is distinct from old.organization_id
     or new.received_at is distinct from old.received_at or new.id is distinct from old.id
     then raise exception '已關聯款項須由整合流程更正或作廢'; end if;
 end if;
 return new;
end $function$;

-- public.guard_location_checkin_insert()
-- Source MD5: 6267d48c46149b6c0a3d0b0d020a1630
CREATE OR REPLACE FUNCTION public.guard_location_checkin_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare a public.attendance%rowtype;
begin
 if new.attendance_id is null then raise exception '請先上班打卡，再紀錄施工地點'; end if;
 select * into a from public.attendance where id=new.attendance_id for update;
 if not found or a.user_id is distinct from new.user_id or a.organization_id is distinct from new.organization_id then
  raise exception '施工地點與出勤班次不一致';
 end if;
 if a.status <> 'clocked_in' or (a.clock_in_at at time zone 'Asia/Taipei')::date <> (now() at time zone 'Asia/Taipei')::date then
  raise exception '請先上班打卡，再紀錄施工地點';
 end if;
 if new.recorded_at > clock_timestamp() or new.recorded_at < a.clock_in_at or (new.recorded_at at time zone 'Asia/Taipei')::date <> (a.clock_in_at at time zone 'Asia/Taipei')::date then
  raise exception '地點時間不屬於目前班次';
 end if;
 if new.site_id is not null and not exists(select 1 from public.sites s where s.id=new.site_id and s.organization_id=new.organization_id) then raise exception '工地不屬於目前組織'; end if;
 if (new.latitude is null) <> (new.longitude is null) or new.latitude not between -90 and 90 or new.longitude not between -180 and 180 then raise exception '定位座標無效'; end if;
 if new.source in ('web_gps','line_location') and new.latitude is not null and exists(
   select 1 from public.location_checkins l where l.attendance_id=a.id
    and l.user_id=new.user_id and l.organization_id=new.organization_id
    and l.source in ('web_gps','line_location')
    and l.recorded_at between new.recorded_at-interval '60 seconds' and new.recorded_at+interval '60 seconds'
    and abs(l.latitude-new.latitude)<0.0001 and abs(l.longitude-new.longitude)<0.0001
 ) then raise exception '短時間內已有相同定位紀錄，無須重複登錄'; end if;
 return new;
end; $function$;

-- public.guard_org_spend_settings_insert()
-- Source MD5: f45ce258933ca2d01f045b405cba9459
CREATE OR REPLACE FUNCTION public.guard_org_spend_settings_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 if auth.uid() is not null and not coalesce(public.current_user_is_boss_like(),false) then
   if new.organization_id is distinct from public.current_user_org_id()
      or new.report_review_threshold_ntd is distinct from 3000::numeric then
     raise exception '無權設定組織審核門檻';
   end if;
 end if;
 return new;
end; $function$;

-- public.guard_org_spend_settings_write()
-- Source MD5: 4f5a6b1f65a89b241f742ff8eb96d530
CREATE OR REPLACE FUNCTION public.guard_org_spend_settings_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 if auth.uid() is not null and not coalesce(public.current_user_is_boss_like(),false) then
   raise exception '僅管理員可修改組織支出設定';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end; $function$;

-- public.guard_photo_delete_intent()
-- Source MD5: 4a9d1fe5f4e8ca00594a4d67bd5e69b7
CREATE OR REPLACE FUNCTION public.guard_photo_delete_intent()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 if tg_op='INSERT' then
  if new.deletion_requested_at is not null or new.deletion_requested_by is not null then raise exception '照片刪除需使用正式操作'; end if;
 else
  if current_user in ('authenticated','service_role') and (new.deletion_requested_at is distinct from old.deletion_requested_at or new.deletion_requested_by is distinct from old.deletion_requested_by or old.deletion_requested_at is not null) then raise exception '照片刪除確認中，不可修改'; end if;
 end if;
 return new;
end $function$;

-- public.guard_photo_identity()
-- Source MD5: 66bd4bef365a942e0946c6581fff12f3
CREATE OR REPLACE FUNCTION public.guard_photo_identity()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 if auth.uid() is not null and (new.storage_path is distinct from old.storage_path or new.source is distinct from old.source
 or new.uploaded_by is distinct from old.uploaded_by or new.organization_id is distinct from old.organization_id) then
 raise exception '照片來源及所有權不可修改'; end if;
 if auth.uid() is not null and new.site_id is distinct from old.site_id and new.site_id is not null and not public.photo_site_allowed(new.site_id) then
 raise exception '無權存取該工地'; end if;
 return new;
end; $function$;

-- public.guard_quotation_item_parent()
-- Source MD5: fd03ef8f180158a899fadbbe85e57933
CREATE OR REPLACE FUNCTION public.guard_quotation_item_parent()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 if new.quotation_id is distinct from old.quotation_id or new.organization_id is distinct from old.organization_id then
  raise exception '報價明細不可變更所屬報價或組織';
 end if;
 return new;
end; $function$;

-- public.guard_receipt_history_links()
-- Source MD5: f0f194b7a2fb475e4d97f65c1b429fe1
CREATE OR REPLACE FUNCTION public.guard_receipt_history_links()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 if tg_op='UPDATE' then
  if old.site_sequence_no is not null and new.site_id is distinct from old.site_id then
   raise exception '歷史收款工地不得變更';
  end if;
 end if;
 if new.site_id is not null and not exists(select 1 from public.sites s where s.id=new.site_id and s.organization_id=new.organization_id) then
  raise exception '工地不屬於此組織';
 end if;
 if new.quotation_id is not null and not exists(select 1 from public.quotations q where q.id=new.quotation_id and q.organization_id=new.organization_id and (new.site_id is null or q.project_id=new.site_id)) then
  raise exception '報價不屬於此組織或工地';
 end if;
 return new;
end $function$;

-- public.guard_report_photo_delete_intent()
-- Source MD5: 80a34a6060a873e9b55f1f414cdbcb99
CREATE OR REPLACE FUNCTION public.guard_report_photo_delete_intent()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_requested timestamptz;
begin
 if new.photo_upload_id is not null then
  select deletion_requested_at into v_requested from public.photo_uploads where id=new.photo_upload_id for update;
  if v_requested is not null then raise exception '照片刪除確認中，不可新增施工回報關聯'; end if;
 end if;
 return new;
end $function$;

-- public.guard_salary_period_write()
-- Source MD5: 3cfc9121c248c489ee5d08556fd3c723
CREATE OR REPLACE FUNCTION public.guard_salary_period_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare keys bigint[]:=array[]::bigint[]; k bigint;
begin
 if tg_table_name='salary_entries' then
  if tg_op<>'INSERT' then keys:=array_append(keys,hashtextextended(old.organization_id::text||':'||old.user_id::text||':'||old.period_year::text||':'||old.period_month::text,0)); end if;
  if tg_op<>'DELETE' then keys:=array_append(keys,hashtextextended(new.organization_id::text||':'||new.user_id::text||':'||new.period_year::text||':'||new.period_month::text,0)); end if;
 else
  if tg_op<>'INSERT' then keys:=array_append(keys,hashtextextended(old.organization_id::text||':'||old.employee_id::text||':'||old.settlement_year::text||':'||old.settlement_month::text,0)); end if;
  if tg_op<>'DELETE' then keys:=array_append(keys,hashtextextended(new.organization_id::text||':'||new.employee_id::text||':'||new.settlement_year::text||':'||new.settlement_month::text,0)); end if;
 end if;
 for k in select distinct unnest(keys) order by 1 loop
  if not pg_try_advisory_xact_lock(k) then raise exception '此成員薪資結算處理中，請稍後再操作' using errcode='55P03'; end if;
 end loop;
 if tg_op='DELETE' then return old; end if;
 return new;
end $function$;

-- public.guard_settlement_expense()
-- Source MD5: ae44d595a30a79cdd6be3f9a5430efc8
CREATE OR REPLACE FUNCTION public.guard_settlement_expense()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 if exists(select 1 from public.employee_advances a where a.expense_report_id=old.id) then
  if tg_op='DELETE' then raise exception '核銷支出有代墊歷史，不可刪除'; end if;
  if exists(select 1 from public.employee_advances a where a.expense_report_id=old.id and a.status='settled')
    and (new.status is distinct from old.status or new.amount is distinct from old.amount or new.organization_id is distinct from old.organization_id or new.site_id is distinct from old.site_id) then
    raise exception '請先透過代墊取消核銷，不可直接修改核銷支出';
  end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $function$;

-- public.guard_site_details_edit()
-- Source MD5: 24ebeebc7824b30a820cf262ccbb4a3f
CREATE OR REPLACE FUNCTION public.guard_site_details_edit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is not null and (
    new.name is distinct from old.name or
    new.customer_name is distinct from old.customer_name or
    new.address is distinct from old.address
  ) then
    if coalesce(public.current_user_role(), '') not in ('boss', 'owner')
       or old.organization_id is distinct from public.current_user_org_id() then
      raise exception '僅管理員可編輯工地資料' using errcode = '42501';
    end if;
    if nullif(btrim(new.name), '') is null then
      raise exception '請輸入工地名稱' using errcode = '22023';
    end if;
    insert into public.audit_logs (organization_id, action, actor_id, actor_name, target_type, target_id, before_json, after_json, result)
    select old.organization_id, 'site.update', p.id, coalesce(p.name, ''), 'site', old.id::text,
      jsonb_build_object('name', old.name, 'customerName', old.customer_name, 'address', old.address)::text,
      jsonb_build_object('name', new.name, 'customerName', new.customer_name, 'address', new.address)::text,
      'ok'
    from public.profiles p where p.id = auth.uid();
  end if;
  return new;
end;
$function$;

-- public.link_receipt_payment(p_receipt uuid, p_payment uuid, p_method text)
-- Source MD5: c21efe10f1e3fe2d46efae1a54aa2bc7
CREATE OR REPLACE FUNCTION public.link_receipt_payment(p_receipt uuid, p_payment uuid DEFAULT NULL::uuid, p_method text DEFAULT 'other'::text)
 RETURNS receipt_payment_links
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r public.cash_receipt_reports; p public.customer_payments; q public.quotations; result public.receipt_payment_links;
begin
 if auth.uid() is null or not public.current_user_is_boss_like() then raise exception '僅管理員可整合收款'; end if;
 select * into r from public.cash_receipt_reports where id=p_receipt and organization_id=public.current_user_org_id() for update;
 if not found then raise exception '找不到收款回報'; end if;
 select * into result from public.receipt_payment_links where receipt_id=r.id;
 if found then
  if p_payment is not null and p_payment<>result.payment_id then raise exception '收款已關聯其他款項'; end if;
  return result;
 end if;
 if r.status<>'confirmed' or r.quotation_id is null then raise exception '須先確認收款並關聯報價'; end if;
 select * into q from public.quotations where id=r.quotation_id and organization_id=r.organization_id for share;
 if not found or q.workflow_status<>'accepted' or q.deleted_at is not null then raise exception '須關聯有效且已接受報價'; end if;
 if r.site_id is not null and q.project_id is distinct from r.site_id then raise exception '報價不屬於此工地'; end if;
 if p_payment is null then
  if p_method is null or p_method not in ('cash','transfer','check','other') then raise exception '收款方式無效'; end if;
  insert into public.customer_payments(organization_id,quotation_id,payment_number,amount,method,status,received_at,notes,created_by)
  values(r.organization_id,q.id,'FIELD-'||r.id::text,r.amount,p_method,'confirmed',
   coalesce(r.received_on,(r.reported_at at time zone 'Asia/Taipei')::date)::timestamp at time zone 'Asia/Taipei',r.source_note,auth.uid()) returning * into p;
 else
  select * into p from public.customer_payments where id=p_payment and organization_id=r.organization_id for update;
  if not found then raise exception '找不到組織收款'; end if;
  if p.quotation_id<>q.id or p.status<>'confirmed' or p.amount<>r.amount then raise exception '收款關聯資料不一致'; end if;
  if exists(select 1 from public.receipt_payment_links where payment_id=p.id) then raise exception '款項已關聯其他回報'; end if;
 end if;
 insert into public.receipt_payment_links(receipt_id,payment_id,organization_id,linked_by)
 values(r.id,p.id,r.organization_id,auth.uid()) returning * into result;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,after_json,result)
 values(r.organization_id,'receipt.link_payment',auth.uid(),(select name from public.profiles where id=auth.uid()),'cash_receipt',r.id::text,jsonb_build_object('payment_id',p.id)::text,'ok');
 return result;
end $function$;

-- public.link_report_photo_atomic()
-- Source MD5: 4a2657d8170d8c00a2101ae4c84bc00e
CREATE OR REPLACE FUNCTION public.link_report_photo_atomic()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
end $function$;

-- public.list_approver_ids(p_exclude_self boolean)
-- Source MD5: 40df785365193b81a79e661e3b47be82
CREATE OR REPLACE FUNCTION public.list_approver_ids(p_exclude_self boolean DEFAULT true)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(array_agg(p.id), array[]::uuid[])
  from public.profiles p
  where p.organization_id = public.current_user_org_id()
    and (
      p.role::text in ('boss', 'owner', 'admin')
      or coalesce(p.access_template, '') = 'owner'
    )
    and (not p_exclude_self or p.id is distinct from auth.uid());
$function$;

-- public.list_deleted_daily_wage_dates(p_employee uuid, p_year integer, p_month integer)
-- Source MD5: 5d6b6d9baff68d98a1af9930eccb1051
CREATE OR REPLACE FUNCTION public.list_deleted_daily_wage_dates(p_employee uuid, p_year integer, p_month integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_start date; v_result jsonb;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false)
 or not exists(select 1 from public.profiles p where p.id=p_employee and p.organization_id=v_org)
 then raise exception '無權查詢日薪' using errcode='42501'; end if;
 if p_year is null or p_year not between 2000 and 2100 or p_month is null or p_month not between 1 and 12 then raise exception '薪資月份無效'; end if;
 v_start:=make_date(p_year,p_month,1);
 select coalesce(jsonb_agg(d.attendance_date order by d.attendance_date),'[]') into v_result from private.deleted_daily_wage_dates d
 where d.organization_id=v_org and d.user_id=p_employee and d.attendance_date>=v_start and d.attendance_date<v_start+interval '1 month';
 return v_result;
end $function$;

-- public.list_pending_site_purge_cleanups()
-- Source MD5: b61530dc1745778c04e65ad6ced891bc
CREATE OR REPLACE FUNCTION public.list_pending_site_purge_cleanups()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_result jsonb;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false)
 or not coalesce(public.current_user_feature_enabled('site_delete'),false)
 then raise exception '無權查閱待清除附件' using errcode='42501'; end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.requested_at,x.site_id),'[]'::jsonb) into v_result
 from (select c.site_id,min(c.site_name) as site_name,min(c.requested_at) as requested_at,count(*) as pending_count
 from private.site_purge_media_cleanup c where c.organization_id=v_org and c.confirmed_at is null group by c.site_id) x;
 return v_result;
end $function$;

-- public.manage_billing_record(p_quote uuid, p_id uuid, p_action text, p_title text, p_amount numeric)
-- Source MD5: 1209768c25f1d003d1d5c99f104dafe2
CREATE OR REPLACE FUNCTION public.manage_billing_record(p_quote uuid, p_id uuid, p_action text, p_title text DEFAULT NULL::text, p_amount numeric DEFAULT NULL::numeric)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare m public.billing_milestones%rowtype; d public.billing_documents%rowtype; v_org uuid;
begin
 v_org:=public.current_user_org_id();
 if auth.uid() is null or v_org is null or coalesce(public.current_user_role(),'') not in ('boss','owner','admin') or not public.current_user_feature_enabled('quotes') then raise exception '無權管理請款' using errcode='42501'; end if;
 if p_action is null or p_action not in ('void_document','delete_draft','edit_milestone','cancel_milestone') then raise exception '未知操作'; end if;
 perform 1 from public.quotations where id=p_quote and organization_id=v_org for update;
 if not found then raise exception '找不到報價'; end if;
 if p_action in ('void_document','delete_draft') then
  select * into d from public.billing_documents where id=p_id and quotation_id=p_quote and organization_id=v_org for update;
  if not found then raise exception '找不到請款文件'; end if;
  if exists(select 1 from public.payment_allocations where billing_document_id=d.id) or exists(select 1 from public.advance_applications where billing_document_id=d.id) then raise exception '已有收款或預收抵充關聯，不可直接處理'; end if;
  if p_action='void_document' and d.status='issued' then
   -- Existing trigger preserves snapshot, records void metadata and resets the milestone.
   update public.billing_documents set status='void',updated_at=now() where id=d.id;
  elsif p_action='delete_draft' and d.status='draft' then
   delete from public.billing_document_items where billing_document_id=d.id;
   delete from public.billing_documents where id=d.id;
  else raise exception '請款文件狀態不允許此操作'; end if;
 else
  select * into m from public.billing_milestones where id=p_id and quotation_id=p_quote and organization_id=v_org for update;
  if not found then raise exception '找不到請款節點'; end if;
  if m.status <> 'planned' then raise exception '僅待請款節點可操作'; end if;
  if exists(select 1 from public.billing_documents where milestone_id=m.id and status <> 'void') then raise exception '請先處理關聯請款文件'; end if;
  if p_action='edit_milestone' then
   if nullif(btrim(p_title),'') is null or p_amount is null or p_amount < 0 or p_amount::text in ('NaN','Infinity','-Infinity') then raise exception '請輸入正確名稱及金額'; end if;
   update public.billing_milestones set title=btrim(p_title),planned_amount=p_amount,updated_at=now() where id=m.id;
  else
   update public.billing_milestones set status='cancelled',updated_at=now() where id=m.id;
  end if;
 end if;
end $function$;

-- public.manage_temporary_location(p_temporary_location_id uuid, p_name text, p_is_active boolean)
-- Source MD5: 52d3819c208609d52be5c0772392c5e6
CREATE OR REPLACE FUNCTION public.manage_temporary_location(p_temporary_location_id uuid, p_name text DEFAULT NULL::text, p_is_active boolean DEFAULT NULL::boolean)
 RETURNS TABLE(id uuid, name text, is_active boolean, merged_into_site_id uuid)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_org uuid := public.current_user_org_id();
  v_name text;
  v_norm text;
begin
  if auth.uid() is null then raise exception '尚未登入'; end if;
  if not public.current_user_is_boss_like() then
    raise exception '僅管理員可管理暫存地點';
  end if;

  select t.name into v_name
  from public.temporary_locations t
  where t.id = p_temporary_location_id
    and t.organization_id = v_org
  for update;

  if not found then raise exception '找不到暫存地點'; end if;

  if p_name is not null then
    v_name := trim(p_name);
    if v_name = '' then raise exception '地點名稱不可空白'; end if;
    v_norm := public.normalize_temporary_location_name(v_name);
  end if;

  update public.temporary_locations t
  set name = case when p_name is null then t.name else v_name end,
      normalized_name = case when p_name is null then t.normalized_name else v_norm end,
      is_active = coalesce(p_is_active, t.is_active),
      updated_at = now()
  where t.id = p_temporary_location_id
    and t.organization_id = v_org;

  return query
  select t.id, t.name, t.is_active, t.merged_into_site_id
  from public.temporary_locations t
  where t.id = p_temporary_location_id
    and t.organization_id = v_org;
end;
$function$;

-- public.mark_password_changed()
-- Source MD5: 7b1fcec1f6729ae637ade445a3c62e85
CREATE OR REPLACE FUNCTION public.mark_password_changed()
 RETURNS profiles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_row public.profiles;
begin
  if v_uid is null then
    raise exception '尚未登入';
  end if;
  perform set_config('app.allow_privileged_profile_update', 'on', true);
  update public.profiles
    set must_change_password = false
  where id = v_uid
  returning * into v_row;
  if not found then
    raise exception '找不到個人資料';
  end if;
  return v_row;
end;
$function$;

-- public.merge_temporary_location_into_site(p_temporary_location_id uuid, p_site_id uuid)
-- Source MD5: e3e155dda8c412dd7ac3c2c4491b68cf
CREATE OR REPLACE FUNCTION public.merge_temporary_location_into_site(p_temporary_location_id uuid, p_site_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_org uuid := public.current_user_org_id();
  v_temp public.temporary_locations%rowtype;
  v_site public.sites%rowtype;
  v_exp_count integer := 0;
  v_rc_count integer := 0;
  v_adv_count integer := 0;
  v_receipt_ids uuid[];
  v_seq_base integer := 0;
  v_actor_name text := '管理者';
begin
  if auth.uid() is null then
    raise exception '尚未登入';
  end if;
  if not public.current_user_is_boss_like() then
    raise exception '僅老闆／管理者可合併暫存地點';
  end if;

  select * into v_temp
  from public.temporary_locations
  where id = p_temporary_location_id
    and organization_id = v_org
  for update;

  if not found then
    raise exception '找不到暫存地點';
  end if;
  if v_temp.merged_into_site_id is not null then
    raise exception '此暫存地點已合併';
  end if;

  select * into v_site
  from public.sites
  where id = p_site_id
    and organization_id = v_org;

  if not found then
    raise exception '找不到目標工地';
  end if;

  select coalesce(max(site_sequence_no),0)
    into v_seq_base
  from public.cash_receipt_reports
  where site_id = p_site_id
    and status = 'confirmed';

  select array_agg(id)
    into v_receipt_ids
  from public.cash_receipt_reports
  where organization_id = v_org
    and temporary_location_id = p_temporary_location_id;

  update public.expense_reports
  set site_id = p_site_id,
      site_name = v_site.name,
      temporary_location_id = null,
      location_text = case
        when public.normalize_temporary_location_name(location_text) = v_temp.normalized_name
          then null
        else location_text
      end
  where organization_id = v_org
    and temporary_location_id = p_temporary_location_id;
  get diagnostics v_exp_count = row_count;

  update public.cash_receipt_reports
  set site_id = p_site_id,
      site_name = v_site.name,
      temporary_location_id = null,
      location_text = case
        when public.normalize_temporary_location_name(location_text) = v_temp.normalized_name
          then null
        else location_text
      end
  where organization_id = v_org
    and temporary_location_id = p_temporary_location_id;
  get diagnostics v_rc_count = row_count;

  if v_receipt_ids is not null then
    with ranked as (
      select
        id,
        row_number() over (
          order by received_on nulls last, reported_at, id
        ) as rn
      from public.cash_receipt_reports
      where id = any(v_receipt_ids)
        and status = 'confirmed'
        and site_sequence_no is null
    )
    update public.cash_receipt_reports r
    set site_sequence_no = v_seq_base + ranked.rn
    from ranked
    where r.id = ranked.id;
  end if;

  update public.employee_advances
  set site_id = p_site_id,
      site_name = v_site.name,
      temporary_location_id = null,
      location_text = case
        when public.normalize_temporary_location_name(location_text) = v_temp.normalized_name
          then null
        else location_text
      end
  where organization_id = v_org
    and temporary_location_id = p_temporary_location_id;
  get diagnostics v_adv_count = row_count;

  update public.temporary_locations
  set is_active = false,
      merged_into_site_id = p_site_id,
      updated_at = now()
  where id = p_temporary_location_id
    and organization_id = v_org;

  select coalesce(name,'管理者') into v_actor_name
  from public.profiles
  where id = auth.uid();

  insert into public.audit_logs (
    organization_id,
    action,
    actor_id,
    actor_name,
    target_type,
    target_id,
    before_json,
    after_json,
    result,
    message
  )
  values (
    v_org,
    'temporary_location.merge',
    auth.uid(),
    v_actor_name,
    'temporary_location',
    p_temporary_location_id::text,
    jsonb_build_object('temporaryLocation', v_temp.name)::text,
    jsonb_build_object(
      'siteId', p_site_id,
      'siteName', v_site.name,
      'expenseCount', v_exp_count,
      'receiptCount', v_rc_count,
      'advanceCount', v_adv_count
    )::text,
    'ok',
    '將暫存地點合併至正式工地'
  );

  return jsonb_build_object(
    'temporaryLocationId', p_temporary_location_id,
    'temporaryLocationName', v_temp.name,
    'siteId', p_site_id,
    'siteName', v_site.name,
    'expenseCount', v_exp_count,
    'receiptCount', v_rc_count,
    'advanceCount', v_adv_count
  );
end;
$function$;

-- public.normalize_temporary_location_name(p_name text)
-- Source MD5: 43cc1567cbe91012e8d57ac28064287e
CREATE OR REPLACE FUNCTION public.normalize_temporary_location_name(p_name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select lower(regexp_replace(trim(coalesce(p_name,'')), '\s+', ' ', 'g'));
$function$;

-- public.photo_path_allowed(p_path text, p_write boolean)
-- Source MD5: af00f8a0e7a7dd79ba074a33279b349a
CREATE OR REPLACE FUNCTION public.photo_path_allowed(p_path text, p_write boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
end; $function$;

-- public.photo_path_is_finance(p_path text)
-- Source MD5: 9003c5a50fa42dfa02290195911b8648
CREATE OR REPLACE FUNCTION public.photo_path_is_finance(p_path text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select coalesce(split_part(p_path,'/',3) like 'receipt-%',false)
 or exists(select 1 from public.photo_uploads p where p.storage_path=p_path and p.source='app-receipt')
 or exists(select 1 from public.expense_reports e where e.receipt_photo_path=p_path)
 or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=p_path)
 or exists(select 1 from public.employee_advances a where a.receipt_photo_path=p_path)
 or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d
 on d.cash_submission_batch_id=p.batch_id and d.organization_id=p.organization_id and d.profile_id=p.uploaded_by
 where p.storage_path=p_path and d.cash_submission_result is not null)
$function$;

-- public.photo_site_allowed(p_site uuid)
-- Source MD5: 99507d7c9d1bf22809dd015cb0e07622
CREATE OR REPLACE FUNCTION public.photo_site_allowed(p_site uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select p_site is not null and exists(select 1 from public.sites s where s.id=p_site and s.organization_id=public.current_user_org_id())
 and (public.current_user_role() in ('boss','owner','admin')
 or not exists(select 1 from public.site_members m where m.organization_id=public.current_user_org_id())
 or exists(select 1 from public.site_members m where m.organization_id=public.current_user_org_id() and m.site_id=p_site and m.user_id=auth.uid()))
$function$;

-- public.prepare_construction_photo_delete(p_ids uuid[])
-- Source MD5: ea02e8e76d2f29f9c85f1070ac8116fb
CREATE OR REPLACE FUNCTION public.prepare_construction_photo_delete(p_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_result jsonb;
begin
 perform private.check_construction_photo_delete(p_ids);
 update public.photo_uploads set deletion_requested_at=coalesce(deletion_requested_at,clock_timestamp()),deletion_requested_by=auth.uid()
 where id=any(p_ids);
 select jsonb_agg(jsonb_build_object('id',p.id,'storage_path',p.storage_path,'object_exists',
   exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=p.storage_path)) order by p.id)
 into v_result from public.photo_uploads p where p.id=any(p_ids);
 return v_result;
end $function$;

-- public.prepare_line_draft_media_delete(p_org uuid, p_user uuid, p_batch uuid)
-- Source MD5: 1d700d23b5b1a45873e5cebc4489f280
CREATE OR REPLACE FUNCTION public.prepare_line_draft_media_delete(p_org uuid, p_user uuid, p_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
end $function$;

-- public.protect_accepted_change_order_items()
-- Source MD5: 6ef70833c70e119da637af5405935c1c
CREATE OR REPLACE FUNCTION public.protect_accepted_change_order_items()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  st text;
begin
  if tg_op='DELETE' and private.site_finance_purge_allowed('change_order_items',old.id,old.organization_id) then return old; end if;
  select status into st
  from public.change_orders
  where id = coalesce(new.change_order_id, old.change_order_id);

  if st in ('accepted', 'cancelled') then
    raise exception 'accepted or cancelled change order items are immutable';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$;

-- public.protect_attendance_correction_review()
-- Source MD5: 4077a3cd533cad7b6b3f7f59ee38f681
CREATE OR REPLACE FUNCTION public.protect_attendance_correction_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_role text := public.current_user_role();
begin
  if new.organization_id is distinct from old.organization_id
     or new.user_id is distinct from old.user_id then
    raise exception 'attendance correction ownership fields are immutable';
  end if;

  if new.status is distinct from old.status
     and new.status in ('approved', 'rejected') then
    if v_role not in ('boss', 'owner', 'admin') then
      raise exception '無權核准補打卡';
    end if;
    if new.user_id = auth.uid() and v_role not in ('boss', 'owner') then
      raise exception '只有老闆身分可以自行核准自己的補打卡';
    end if;
    if new.reviewed_by is distinct from auth.uid() or new.reviewed_at is null then
      raise exception '補打卡核准人與時間不完整';
    end if;
  end if;

  return new;
end;
$function$;

-- public.protect_frozen_quotation()
-- Source MD5: 673f4d58600bf84c382e4cb5329cd913
CREATE OR REPLACE FUNCTION public.protect_frozen_quotation()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if old.frozen is true then
    if new.tax_mode is distinct from old.tax_mode
       or new.tax_rate is distinct from old.tax_rate
       or new.tax_amount is distinct from old.tax_amount
       or new.amount_before_tax is distinct from old.amount_before_tax
       or new.amount_after_tax is distinct from old.amount_after_tax then
      raise exception 'published quotation tax snapshot is immutable';
    end if;
  end if;
  return new;
end;
$function$;

-- public.protect_frozen_quotation_items()
-- Source MD5: 73c6251651690c2d74710bf6f4d2db11
CREATE OR REPLACE FUNCTION public.protect_frozen_quotation_items()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  ws text;
begin
  if tg_op='DELETE' and private.site_finance_purge_allowed('quotation_items',old.id,old.organization_id) then return old; end if;
  select coalesce(q.workflow_status, 'editing') into ws
  from public.quotations q
  where q.id = coalesce(new.quotation_id, old.quotation_id);

  if ws in ('accepted', 'cancelled') then
    raise exception 'accepted or cancelled quotation items are immutable';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$;

-- public.protect_issued_billing_document()
-- Source MD5: 5ff7e20fa0c4773a2ce974f9af7b94c3
CREATE OR REPLACE FUNCTION public.protect_issued_billing_document()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if tg_op='DELETE' and private.site_finance_purge_allowed('billing_documents',old.id,old.organization_id) then return old; end if;
 if tg_op='DELETE' then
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
   update public.billing_milestones set status='planned',updated_at=now() where id=old.milestone_id and organization_id=old.organization_id and status='billed';
  elsif new.status is distinct from old.status or new.voided_at is distinct from old.voided_at or new.voided_by is distinct from old.voided_by then
   raise exception '正式請款文件狀態不可變更';
  end if;
 end if;
 return new;
end $function$;

-- public.protect_issued_billing_items()
-- Source MD5: bf15ec275d0615fdef5ce5c13f2f4c99
CREATE OR REPLACE FUNCTION public.protect_issued_billing_items()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  st text;
begin
  if tg_op='DELETE' and private.site_finance_purge_allowed('billing_document_items',old.id,old.organization_id) then return old; end if;
  select status into st
  from public.billing_documents
  where id = coalesce(new.billing_document_id, old.billing_document_id);
  if st in ('issued', 'void') then
    raise exception 'issued billing document items are immutable';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$;
