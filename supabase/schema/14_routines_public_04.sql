-- Current production routine definitions; schema reference only.
-- NOT a migration; not safe to execute directly. Ownership and ACL are recorded separately.
-- Captured 2026-12-09. No business rows or credentials exported.

-- public.protect_profile_privileged_columns()
-- Source MD5: 05f02017eaede38b84f827185a1c040e
CREATE OR REPLACE FUNCTION public.protect_profile_privileged_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if current_setting('app.allow_privileged_profile_update', true) = 'on' then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.organization_id is distinct from old.organization_id
     or new.role is distinct from old.role
     or new.finance_authorized is distinct from old.finance_authorized
     or new.access_template is distinct from old.access_template
     or new.role_group_name is distinct from old.role_group_name
     or new.role_group_id is distinct from old.role_group_id
     or new.features is distinct from old.features
     or new.permission_overrides is distinct from old.permission_overrides
     or new.login_id is distinct from old.login_id
     or new.must_change_password is distinct from old.must_change_password then
    raise exception 'privileged profile fields cannot be changed by clients';
  end if;
  return new;
end;
$function$;

-- public.protect_purchase_approval_transition()
-- Source MD5: 0bf3b2f5857d33bf7706686b1af59ed9
CREATE OR REPLACE FUNCTION public.protect_purchase_approval_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_role text := public.current_user_role();
begin
  if new.organization_id is distinct from old.organization_id
     or new.user_id is distinct from old.user_id then
    raise exception 'purchase ownership fields are immutable';
  end if;

  if new.status is distinct from old.status
     and new.status::text in ('approved', 'rejected') then
    if v_role not in ('boss', 'owner', 'admin') then
      raise exception '無權核准此採購';
    end if;
    if new.user_id = auth.uid() and v_role not in ('boss', 'owner') then
      raise exception '只有老闆身分可以自行核准自己的採購';
    end if;
    if new.approved_by is distinct from auth.uid() or new.approved_at is null then
      raise exception '核准人與核准時間不完整';
    end if;
  end if;

  if (
    new.approved_by is distinct from old.approved_by
    or new.approved_at is distinct from old.approved_at
    or new.rejected_reason is distinct from old.rejected_reason
  ) and v_role not in ('boss', 'owner', 'admin') then
    raise exception '無權變更採購核准欄位';
  end if;

  return new;
end;
$function$;

-- public.protect_quotation_privileged_transition()
-- Source MD5: 80650d07c1f686b92f250f0710ac7f22
CREATE OR REPLACE FUNCTION public.protect_quotation_privileged_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_role text := public.current_user_role();
  v_manager boolean := v_role in ('boss', 'owner', 'admin');
begin
  if new.organization_id is distinct from old.organization_id
     or new.created_by is distinct from old.created_by then
    raise exception 'quotation ownership fields are immutable';
  end if;

  if new.workflow_status is distinct from old.workflow_status
     and new.workflow_status in (
       'exported',
       'sent_to_customer',
       'accepted',
       'rejected',
       'cancelled'
     )
     and not v_manager then
    raise exception '無權變更正式報價狀態';
  end if;

  if new.status is distinct from old.status
     and new.status::text <> 'draft'
     and not v_manager then
    raise exception '無權發布正式報價';
  end if;

  if (
    new.deleted_at is distinct from old.deleted_at
    or new.deleted_by is distinct from old.deleted_by
    or new.delete_reason is distinct from old.delete_reason
  ) then
    if not v_manager then
      raise exception '無權刪除報價';
    end if;
    if new.deleted_at is not null and new.deleted_by is distinct from auth.uid() then
      raise exception '報價刪除者必須是目前使用者';
    end if;
  end if;

  return new;
end;
$function$;

-- public.protect_quotation_version_immutable()
-- Source MD5: 0795f1bb0f3216fc5e37537f2fcfee13
CREATE OR REPLACE FUNCTION public.protect_quotation_version_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if tg_op='DELETE' and private.site_finance_purge_allowed('quotation_versions',old.id,old.organization_id) then return old; end if;
  if tg_op = 'DELETE' then
    raise exception 'quotation versions cannot be hard-deleted';
  end if;

  if tg_op = 'UPDATE' then
    if new.snapshot is distinct from old.snapshot
      or new.version_no is distinct from old.version_no
      or new.quote_number is distinct from old.quote_number
      or new.quotation_id is distinct from old.quotation_id
      or new.organization_id is distinct from old.organization_id
      or new.exported_at is distinct from old.exported_at
      or new.exported_by is distinct from old.exported_by
      or new.export_format is distinct from old.export_format
    then
      raise exception 'quotation version content is immutable';
    end if;
    return new;
  end if;

  return new;
end;
$function$;

-- public.publish_org_announcement(p_title text, p_body text, p_id uuid)
-- Source MD5: 1677baede4ecc19943d77d8c68c1c34c
CREATE OR REPLACE FUNCTION public.publish_org_announcement(p_title text, p_body text, p_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_existing public.org_announcements%rowtype;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '無權發布公告' using errcode='42501'; end if;
 if p_id is null or p_title is null or p_body is null or char_length(btrim(p_title)) not between 1 and 100 or char_length(btrim(p_body)) not between 1 and 5000 then raise exception '公告標題或內容格式不符'; end if;
 perform pg_advisory_xact_lock(hashtextextended('org-announcement:'||v_org::text,0));
 select * into v_existing from public.org_announcements where id=p_id;
 if found then
   if v_existing.organization_id=v_org and v_existing.published_by=auth.uid() and v_existing.title=btrim(p_title) and v_existing.body=btrim(p_body) then return p_id; end if;
   raise exception '公告識別碼衝突';
 end if;
 update public.org_announcements set withdrawn_at=now() where organization_id=v_org and withdrawn_at is null;
 insert into public.org_announcements(id,organization_id,title,body,published_by) values(p_id,v_org,btrim(p_title),btrim(p_body),auth.uid());
 return p_id;
end $function$;

-- public.recalc_change_order_amounts(p_co_id uuid)
-- Source MD5: 5191e4371d8e33d227f2e9ddd6723b5a
CREATE OR REPLACE FUNCTION public.recalc_change_order_amounts(p_co_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c record;
  items_sum numeric(12,2);
  discount_amt numeric(12,2);
  taxable numeric(12,2);
  tax_amt numeric(12,2);
  after_amt numeric(12,2);
  rate numeric(8,4);
begin
  select * into c from public.change_orders where id = p_co_id for update;
  if not found then
    return;
  end if;
  if c.status in ('accepted', 'cancelled') then
    return;
  end if;

  select coalesce(sum(amount), 0) into items_sum
  from public.change_order_items
  where change_order_id = p_co_id;

  discount_amt := coalesce(c.discount, 0);
  if discount_amt < 0 then discount_amt := 0; end if;
  taxable := greatest(items_sum - discount_amt, 0);

  rate := coalesce(c.tax_rate, 0.05);
  if c.tax_mode = 'zero' then
    tax_amt := 0;
    after_amt := round(taxable::numeric, 2);
    rate := 0;
  elsif c.tax_mode = 'exclusive' then
    tax_amt := round((taxable * rate)::numeric, 2);
    after_amt := round((taxable + tax_amt)::numeric, 2);
  else
    after_amt := round(taxable::numeric, 2);
    tax_amt := round((after_amt - after_amt / (1 + rate))::numeric, 2);
  end if;

  update public.change_orders
  set
    amount_before_tax = items_sum,
    tax_amount = tax_amt,
    amount_after_tax = after_amt,
    tax_rate = rate,
    updated_at = now()
  where id = p_co_id;
end;
$function$;

-- public.recalc_quotation_amounts_from_items(p_quote_id uuid)
-- Source MD5: d81b68548d3de89069e4c34a035ead6a
CREATE OR REPLACE FUNCTION public.recalc_quotation_amounts_from_items(p_quote_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  q record;
  items_sum numeric(12,2);
  discount_amt numeric(12,2);
  taxable numeric(12,2);
  tax_amt numeric(12,2);
  after_amt numeric(12,2);
  rate numeric(8,4);
begin
  select * into q from public.quotations where id = p_quote_id for update;
  if not found then
    return;
  end if;
  if coalesce(q.workflow_status, 'editing') in ('accepted', 'cancelled') then
    return;
  end if;

  select coalesce(sum(amount), 0) into items_sum
  from public.quotation_items
  where quotation_id = p_quote_id;

  discount_amt := coalesce(q.discount, 0);
  if discount_amt < 0 then discount_amt := 0; end if;
  taxable := greatest(items_sum - discount_amt, 0);

  rate := coalesce(q.tax_rate, 0.05);
  if q.tax_mode = 'zero' then
    tax_amt := 0;
    after_amt := round(taxable::numeric, 2);
    rate := 0;
  elsif q.tax_mode = 'exclusive' then
    tax_amt := round((taxable * rate)::numeric, 2);
    after_amt := round((taxable + tax_amt)::numeric, 2);
  else
    after_amt := round(taxable::numeric, 2);
    tax_amt := round((after_amt - after_amt / (1 + rate))::numeric, 2);
  end if;

  update public.quotations
  set
    amount_before_tax = items_sum,
    tax_amount = tax_amt,
    amount_after_tax = after_amt,
    tax_rate = rate,
    updated_at = now()
  where id = p_quote_id;
end;
$function$;

-- public.release_line_event_lease(p_user_id text, p_token uuid)
-- Source MD5: 960a831279ba791a611ce85fadd4367c
CREATE OR REPLACE FUNCTION public.release_line_event_lease(p_user_id text, p_token uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  delete from public.line_event_leases where line_user_id = p_user_id and token = p_token;
$function$;

-- public.release_salary_statement(p_id uuid)
-- Source MD5: 1dccc3dfd15268a8db7657dc07108544
CREATE OR REPLACE FUNCTION public.release_salary_statement(p_id uuid)
 RETURNS salary_statements
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare result public.salary_statements; latest public.salary_statements;
begin
 if auth.uid() is null or not public.current_user_is_boss_like() then raise exception '僅管理員可發放薪資單'; end if;
 select * into result from public.salary_statements where id=p_id and organization_id=public.current_user_org_id();
 if not found then raise exception '找不到薪資單'; end if;
 perform pg_advisory_xact_lock(hashtextextended(result.organization_id::text||':'||result.employee_id::text||':'||result.period_year::text||':'||result.period_month::text,0));
 select * into result from public.salary_statements where id=p_id and organization_id=public.current_user_org_id() for update;
 if result.status='released' then return result; end if;
 latest:=public.confirm_salary_statement(result.employee_id,result.period_year,result.period_month);
 if latest.id<>result.id then raise exception '薪資資料已變更，請重新確認'; end if;
 if exists(select 1 from public.salary_entries e where e.organization_id=result.organization_id and e.user_id=result.employee_id and e.period_year=result.period_year and e.period_month=result.period_month and e.status in ('draft','pending')) then raise exception '仍有待確認薪資'; end if;
 if exists(select 1 from public.salary_statements s where s.organization_id=result.organization_id and s.employee_id=result.employee_id and s.period_year=result.period_year and s.period_month=result.period_month and s.version>result.version) then raise exception '請發放最新版本'; end if;
 update public.salary_statements set status='released',released_by=auth.uid(),released_at=now() where id=p_id returning * into result;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,after_json,result) values(result.organization_id,'salary_statement.release',auth.uid(),(select name from public.profiles where id=auth.uid()),'salary_statement',result.id::text,jsonb_build_object('version',result.version)::text,'ok');
 return result;
end $function$;

-- public.review_cash_receipt_atomic(p_id uuid, p_decision text, p_note text)
-- Source MD5: a3a3b38fa10db2f99820abbd0f252290
CREATE OR REPLACE FUNCTION public.review_cash_receipt_atomic(p_id uuid, p_decision text, p_note text DEFAULT NULL::text)
 RETURNS cash_receipt_reports
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 old_row public.cash_receipt_reports%rowtype;
 new_row public.cash_receipt_reports%rowtype;
 next_seq integer;
 actor_name text;
begin
 if auth.uid() is null or not public.current_user_is_boss_like() then raise exception '僅管理員可確認收款'; end if;
 if p_decision is null or p_decision not in ('confirm','return','cancel') then raise exception '無效審核操作'; end if;
 select * into old_row from public.cash_receipt_reports where id=p_id and organization_id=public.current_user_org_id() for update;
 if not found then raise exception '找不到收款回報'; end if;
 if old_row.status not in ('pending_confirm','returned') and not (p_decision='cancel' and old_row.status='confirmed') then raise exception '收款已處理'; end if;
 next_seq:=old_row.site_sequence_no;
 if p_decision='confirm' and old_row.site_id is not null then
   perform pg_advisory_xact_lock(hashtextextended(old_row.organization_id::text||':'||old_row.site_id::text,0));
   select coalesce(max(site_sequence_no),0)+1 into next_seq from public.cash_receipt_reports
   where organization_id=old_row.organization_id and site_id=old_row.site_id;
 end if;
 update public.cash_receipt_reports set status=case p_decision when 'confirm' then 'confirmed' when 'return' then 'returned' else 'cancelled' end,
 site_sequence_no=next_seq,confirmed_by=auth.uid(),confirmed_at=now(),confirm_note=nullif(trim(p_note),'')
 where id=old_row.id and organization_id=old_row.organization_id returning * into new_row;
 if not found then raise exception '無法更新收款'; end if;
 select name into actor_name from public.profiles where id=auth.uid();
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(old_row.organization_id,'receipt.'||p_decision,auth.uid(),actor_name,'cash_receipt',old_row.id::text,row_to_json(old_row)::text,row_to_json(new_row)::text,'ok');
 return new_row;
end $function$;

-- public.set_org_id_from_profile()
-- Source MD5: 3592cba00e02ccc93e642320f3cd8d6b
CREATE OR REPLACE FUNCTION public.set_org_id_from_profile()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.organization_id is null then
    new.organization_id := public.current_user_org_id();
  end if;
  if new.organization_id is null then
    raise exception '無法決定組織，請確認 profiles 已建立';
  end if;
  return new;
end;
$function$;

-- public.set_site_members_atomic(p_site_id uuid, p_user_ids uuid[])
-- Source MD5: f8a422223303e655811b38aae624c8e2
CREATE OR REPLACE FUNCTION public.set_site_members_atomic(p_site_id uuid, p_user_ids uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 v_actor uuid := auth.uid();
 v_org uuid := public.current_user_org_id();
 v_actor_name text;
 v_before uuid[];
 v_after uuid[];
begin
 if v_actor is null or v_org is null or not public.current_user_is_boss_like() then
  raise exception '僅管理員可設定工地權限' using errcode='42501';
 end if;
 select name into v_actor_name from public.profiles where id=v_actor and organization_id=v_org and coalesce(account_status,'active')='active';
 if not found then raise exception '無權設定工地權限' using errcode='42501'; end if;
 if p_user_ids is null or array_position(p_user_ids,null) is not null then raise exception '成員資料無效'; end if;
 perform 1 from public.sites where id=p_site_id and organization_id=v_org for update;
 if not found then raise exception '無權存取此工地' using errcode='42501'; end if;
 select coalesce(array_agg(distinct u order by u),array[]::uuid[]) into v_after from unnest(p_user_ids) as t(u);
 if exists(select 1 from unnest(v_after) u where not exists(select 1 from public.profiles p where p.id=u and p.organization_id=v_org))
 or exists(select 1 from public.site_members m where m.site_id=p_site_id and m.organization_id is distinct from v_org)
 then raise exception '成員不屬於目前組織' using errcode='42501'; end if;
 select coalesce(array_agg(user_id order by user_id),array[]::uuid[]) into v_before from public.site_members where site_id=p_site_id;
 delete from public.site_members where site_id=p_site_id and organization_id=v_org and not(user_id=any(v_after));
 insert into public.site_members(organization_id,site_id,user_id,created_by)
 select v_org,p_site_id,u,v_actor from unnest(v_after) as t(u)
 on conflict(site_id,user_id) do nothing;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(v_org,'permission.update',v_actor,v_actor_name,'site_members',p_site_id::text,
  jsonb_build_object('userIds',v_before)::text,jsonb_build_object('userIds',v_after)::text,'ok');
 return p_site_id;
end $function$;

-- public.settle_employee_advances_atomic(p_ids uuid[], p_note text)
-- Source MD5: 5a4279ae1104a93d47e2603c83973e6b
CREATE OR REPLACE FUNCTION public.settle_employee_advances_atomic(p_ids uuid[], p_note text DEFAULT NULL::text)
 RETURNS uuid[]
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_org uuid := public.current_user_org_id();
  v_actor uuid := auth.uid();
  v_name text;
  a public.employee_advances%rowtype;
  v_expense uuid;
  v_ids uuid[] := '{}';
  v_count integer;
begin
  if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then
    raise exception '僅管理員可核銷代墊';
  end if;
  if coalesce(cardinality(p_ids),0)<>1 or array_position(p_ids,null) is not null then raise exception '請逐筆核銷代墊'; end if;
  select name into v_name from public.profiles where id=v_actor and organization_id=v_org;
  if v_name is null then raise exception '找不到管理員資料'; end if;
  -- Lock in deterministic order, validate the entire requested set before inserting.
  perform 1 from public.employee_advances where id=any(p_ids) and organization_id=v_org order by id for update;
  select count(*) into v_count from public.employee_advances where id=any(p_ids) and organization_id=v_org and status='open';
  if v_count <> cardinality(p_ids) then raise exception '代墊已核銷、重複選取或無權操作，請重新整理'; end if;
  for a in select * from public.employee_advances where id=any(p_ids) and organization_id=v_org order by id loop
    if a.site_id is not null and not exists(select 1 from public.sites s where s.id=a.site_id and s.organization_id=v_org) then raise exception '工地不屬於目前組織'; end if;
    insert into public.expense_reports(organization_id,site_id,site_name,temporary_location_id,location_text,item,amount,note,receipt_photo_path,status,reported_by,reported_by_name,reviewed_by,reviewed_at,review_note)
    values(v_org,a.site_id,a.site_name,a.temporary_location_id,a.location_text,'代墊核銷 · 1 筆',a.amount,coalesce(nullif(btrim(p_note),''),'核銷代墊（'||a.employee_name||'）'),null,'confirmed',v_actor,v_name,v_actor,now(),'代墊核銷')
    returning id into v_expense;
    update public.employee_advances set status='settled',settled_at=now(),settled_by=v_actor,expense_report_id=v_expense where id=a.id and organization_id=v_org and status='open';
    if not found then raise exception '代墊狀態已變更'; end if;
    v_ids:=array_append(v_ids,v_expense);
  end loop;
  return v_ids;
end; $function$;

-- public.site_purge_cleanup_allowed(p_path text)
-- Source MD5: 568891205efd45fa991f25bee064093b
CREATE OR REPLACE FUNCTION public.site_purge_cleanup_allowed(p_path text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 select coalesce(public.current_user_is_boss_like(),false)
 and coalesce(public.current_user_feature_enabled('site_delete'),false)
 and auth.uid() is not null
 and exists(select 1 from private.site_purge_media_cleanup c
  join storage.objects o on o.bucket_id='site-photos' and o.name=c.storage_path
   and o.id=c.object_id and (to_jsonb(o)->>'version') is not distinct from c.object_version
  where c.storage_path=p_path and c.organization_id=public.current_user_org_id()
   and c.confirmed_at is null)
 and not exists(select 1 from public.photo_uploads p where p.storage_path=p_path)
 and not exists(select 1 from public.expense_reports e where e.receipt_photo_path=p_path)
 and not exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=p_path)
 and not exists(select 1 from public.employee_advances a where a.receipt_photo_path=p_path)
$function$;

-- public.site_purge_path_reserved(p_path text)
-- Source MD5: 0d39c576fbef6820cf05fc8504f172ec
CREATE OR REPLACE FUNCTION public.site_purge_path_reserved(p_path text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 select exists(select 1 from private.site_purge_media_cleanup c
  where c.storage_path=p_path and c.organization_id=public.current_user_org_id())
$function$;

-- public.submit_line_cash_atomic(p_draft_id uuid, p_org uuid, p_user uuid, p_line_user_id text)
-- Source MD5: b5f7409c9d5df8d4eab006fc9cb93ec5
CREATE OR REPLACE FUNCTION public.submit_line_cash_atomic(p_draft_id uuid, p_org uuid, p_user uuid, p_line_user_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 d public.line_flow_drafts%rowtype;
 a public.profiles%rowtype;
 p jsonb;
 v_kind text; v_site uuid; v_site_name text; v_location text; v_item text;
 v_batch uuid; v_path text; v_paths text[];
 v_amount numeric(14,2); v_threshold numeric(14,2); v_needs_review boolean;
 v_result jsonb; v_id uuid; v_status text; v_place text; v_count integer;
begin
 select * into a from public.profiles where id=p_user and organization_id=p_org and line_user_id=p_line_user_id and coalesce(account_status,'active')='active';
 if not found or nullif(p_line_user_id,'') is null then raise exception 'LINE 身分驗證失敗' using errcode='42501'; end if;
 select * into d from public.line_flow_drafts where id=p_draft_id and organization_id=p_org and profile_id=p_user and line_user_id=p_line_user_id and flow_type='purchase' for update;
 if not found then raise exception '找不到記帳草稿' using errcode='42501'; end if;
 if d.cash_submission_result is not null then return d.cash_submission_result; end if;
 if not d.cash_atomic_ready then raise exception '舊版記帳草稿需先由管理員確認是否已送出'; end if;
 if d.flow_status not in ('collecting','awaiting_confirmation','paused') or coalesce(d.current_step,'') not in ('attach_receipt','confirm') or d.last_activity_at < clock_timestamp()-interval '24 hours' then raise exception '記帳草稿未達送出條件或已過期'; end if;
 p:=d.draft_payload;
 v_kind:=p->>'kind';
 if coalesce(v_kind,'') not in ('expense','receipt') then raise exception '記帳類型無效'; end if;
 if coalesce(p->>'amount','') !~ '^[0-9]+([.][0-9]{1,2})?$' then raise exception '金額無效'; end if;
 v_amount:=(p->>'amount')::numeric;
 if v_amount<=0 then raise exception '金額無效'; end if;
 if coalesce(p->>'misc','false')='true' or nullif(p->>'siteId','') is null then
  v_site_name:='雜項（無工地）';
 else
  v_site:=(p->>'siteId')::uuid;
  select name into v_site_name from public.sites where id=v_site and organization_id=p_org and status in ('active','pending_close','warranty') for update;
  if not found or (not(coalesce(a.role::text,'') in ('boss','owner','admin') or coalesce(a.access_template,'') in ('owner','admin'))
   and exists(select 1 from public.site_members where organization_id=p_org)
   and not exists(select 1 from public.site_members where organization_id=p_org and site_id=v_site and user_id=p_user)) then raise exception '無權存取此工地' using errcode='42501'; end if;
 end if;
 v_location:=nullif(btrim(p->>'locationText'),'');
 v_place:=v_site_name||case when v_location is null then '' else '（'||v_location||'）' end;
 v_batch:=nullif(p->>'batchId','')::uuid;
 v_path:=coalesce(nullif(p->>'receiptPhotoPath',''),nullif(p->'receiptPaths'->>0,''));
 if p ? 'receiptPaths' and jsonb_typeof(p->'receiptPaths') <> 'array' then raise exception '收據清單無效'; end if;
 select coalesce(array_agg(distinct x),array[]::text[]) into v_paths from jsonb_array_elements_text(coalesce(p->'receiptPaths','[]'::jsonb)) x;
 if v_path is not null and not(v_path=any(v_paths)) then v_paths:=array_append(v_paths,v_path); end if;
 if cardinality(v_paths)>0 or v_batch is not null then
  if v_batch is null then raise exception '收據缺少批次識別'; end if;
  perform 1 from public.photo_uploads q where q.organization_id=p_org and q.uploaded_by=p_user and q.batch_id=v_batch order by q.id for update;
  if exists(select 1 from public.photo_uploads q where q.organization_id=p_org and q.uploaded_by=p_user and q.batch_id=v_batch and (
   q.status<>'pending' or q.source<>'line' or q.deletion_requested_at is not null or public.photo_path_is_finance(q.storage_path)
   or split_part(q.storage_path,'/',1) is distinct from p_org::text or split_part(q.storage_path,'/',2) is distinct from p_user::text
   or not exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=q.storage_path)
  )) or exists(select 1 from unnest(v_paths) x where not exists(select 1 from public.photo_uploads q where q.organization_id=p_org and q.uploaded_by=p_user and q.batch_id=v_batch and q.storage_path=x)) then raise exception '收據附件尚未確認，請重新確認草稿'; end if;
  if v_path is null then raise exception '收據缺少主要附件識別'; end if;
 end if;
 if v_kind='expense' then
  v_item:=btrim(coalesce(p->>'item',''));
  if length(v_item)<2 then raise exception '支出項目缺失'; end if;
  select report_review_threshold_ntd into v_threshold from public.org_spend_settings where organization_id=p_org;
  v_threshold:=coalesce(v_threshold,3000);
  v_needs_review:=v_amount>=v_threshold;
  v_status:=case when v_needs_review then 'pending_review' else 'confirmed' end;
  insert into public.expense_reports(organization_id,site_id,site_name,location_text,item,amount,receipt_photo_path,status,reported_by,reported_by_name,reviewed_by,reviewed_at,review_note)
  values(p_org,v_site,v_site_name,v_location,v_item,v_amount,v_path,v_status,p_user,a.name,
   case when v_needs_review then null else p_user end,case when v_needs_review then null else now() end,
   case when v_needs_review then null else '小額免審（門檻 NT$'||v_threshold::text||'）' end) returning id into v_id;
 else
  v_needs_review:=true; v_status:='pending_confirm';
  insert into public.cash_receipt_reports(organization_id,site_id,site_name,location_text,amount,source_note,proof_photo_path,status,reported_by,reported_by_name)
  values(p_org,v_site,v_site_name,v_location,v_amount,nullif(p->>'sourceNote',''),v_path,v_status,p_user,a.name) returning id into v_id;
 end if;
 if v_batch is not null then
  update public.photo_uploads set status='linked' where organization_id=p_org and uploaded_by=p_user and batch_id=v_batch;
 end if;
 v_result:=jsonb_build_object('id',v_id,'kind',v_kind,'status',v_status,'amount',v_amount,'item',v_item,'placeLabel',v_place);
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,after_json,result)
 values(p_org,v_kind||'.create',p_user,a.name,case when v_kind='expense' then 'expense_report' else 'cash_receipt' end,v_id::text,
 (v_result||jsonb_build_object('source','line','draftId',d.id,'batchId',v_batch))::text,'ok');
 if v_needs_review then
  insert into public.notices(organization_id,user_id,kind,title,detail,status,unread,href)
  select p_org,b.id,'todo',case when v_kind='expense' then '支出待審核：'||v_item else '收款待確認：NT$'||v_amount::text end,
  'NT$'||v_amount::text||' · '||v_place||'（LINE）','open',true,'/expenses' from public.profiles b
  where b.organization_id=p_org and b.id<>p_user and coalesce(b.account_status,'active')='active'
  and (b.role::text in ('boss','owner') or b.access_template='owner');
 end if;
 update public.line_flow_drafts set flow_status='completed',current_step=null,draft_payload='{}'::jsonb,paused_at=null,expires_at=null,last_activity_at=now(),updated_at=now(),
 cash_submission_result=v_result,cash_submission_batch_id=v_batch where id=d.id;
 if not found then raise exception '草稿完成失敗'; end if;
 return v_result;
end $function$;

-- public.swap_expense_category_order_atomic(p_first uuid, p_second uuid, p_first_order integer, p_second_order integer)
-- Source MD5: 120d11475e57278acd6714a58093002a
CREATE OR REPLACE FUNCTION public.swap_expense_category_order_atomic(p_first uuid, p_second uuid, p_first_order integer, p_second_order integer)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 v_org uuid:=public.current_user_org_id();
 v_actor uuid:=auth.uid();
 v_name text;
 a public.expense_categories%rowtype;
 b public.expense_categories%rowtype;
 v_count integer;
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可調整支出分類' using errcode='42501'; end if;
 if p_first is null or p_second is null or p_first=p_second or p_first_order is null or p_second_order is null then raise exception '分類排序識別無效'; end if;
 perform 1 from public.expense_categories where organization_id=v_org and id in(p_first,p_second) order by id for update;
 get diagnostics v_count=row_count;
 if v_count<>2 then raise exception '找不到組織支出分類' using errcode='42501'; end if;
 select * into a from public.expense_categories where id=p_first and organization_id=v_org;
 select * into b from public.expense_categories where id=p_second and organization_id=v_org;
 if a.sort_order is distinct from p_first_order or b.sort_order is distinct from p_second_order then raise exception '分類排序已變更，請重新整理'; end if;
 if a.sort_order=b.sort_order then raise exception '兩筆分類排序相同，請聯絡管理員確認'; end if;
 update public.expense_categories set sort_order=case when id=p_first then b.sort_order else a.sort_order end,updated_at=clock_timestamp()
 where organization_id=v_org and id in(p_first,p_second);
 get diagnostics v_count=row_count;
 if v_count<>2 then raise exception '分類排序未完成'; end if;
 select name into v_name from public.profiles where id=v_actor and organization_id=v_org;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(v_org,'expense_category.reorder',v_actor,v_name,'expense_category',p_first::text,
 jsonb_build_object('firstId',p_first,'firstOrder',a.sort_order,'secondId',p_second,'secondOrder',b.sort_order)::text,
 jsonb_build_object('firstId',p_first,'firstOrder',b.sort_order,'secondId',p_second,'secondOrder',a.sort_order)::text,'ok');
 return v_count;
end $function$;

-- public.sync_finance_temporary_location()
-- Source MD5: b20c387ec43b98ce3e4cc5da8f4bffd5
CREATE OR REPLACE FUNCTION public.sync_finance_temporary_location()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_temp public.temporary_locations%rowtype;
  v_site_name text;
  v_org uuid := coalesce(new.organization_id, public.current_user_org_id());
begin
  if new.site_id is not null then
    new.temporary_location_id := null;
    return new;
  end if;

  if new.temporary_location_id is null then
    new.site_name := null;
    return new;
  end if;

  if v_org is null then
    raise exception '找不到所屬組織';
  end if;

  select *
    into v_temp
  from public.temporary_locations
  where id = new.temporary_location_id
    and organization_id = v_org;

  if not found then
    raise exception '暫存地點不屬於目前組織';
  end if;

  if v_temp.merged_into_site_id is not null then
    select s.name into v_site_name
    from public.sites s
    where s.id = v_temp.merged_into_site_id
      and s.organization_id = v_org;

    if v_site_name is not null then
      new.site_id := v_temp.merged_into_site_id;
      new.site_name := v_site_name;
      new.temporary_location_id := null;
      return new;
    end if;
  end if;

  if not v_temp.is_active then
    raise exception '此暫存地點已停用';
  end if;

  new.site_name := v_temp.name;
  return new;
end;
$function$;

-- public.touch_quotation_updated_at()
-- Source MD5: 17f2f0d2400bc5554b986e5d98ce0e51
CREATE OR REPLACE FUNCTION public.touch_quotation_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.updated_at := now();
  return new;
end;
$function$;

-- public.trg_recalc_change_order_amounts()
-- Source MD5: cc043bbe5f864c40e82b23b9c7870a9a
CREATE OR REPLACE FUNCTION public.trg_recalc_change_order_amounts()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.recalc_change_order_amounts(
    coalesce(new.change_order_id, old.change_order_id)
  );
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$;

-- public.trg_recalc_quotation_amounts()
-- Source MD5: e55829c43c72f5f8c68d73150e5b50a2
CREATE OR REPLACE FUNCTION public.trg_recalc_quotation_amounts()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.recalc_quotation_amounts_from_items(
    coalesce(new.quotation_id, old.quotation_id)
  );
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$;

-- public.upsert_employee_pay_setting_atomic(p_user_id uuid, p_pay_type text, p_base_amount numeric, p_effective_from date, p_note text)
-- Source MD5: 0c261ca97e10fa8370e0ccae3f760399
CREATE OR REPLACE FUNCTION public.upsert_employee_pay_setting_atomic(p_user_id uuid, p_pay_type text, p_base_amount numeric, p_effective_from date, p_note text DEFAULT NULL::text)
 RETURNS employee_pay_settings
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid();
 v_before public.employee_pay_settings%rowtype; v_after public.employee_pay_settings%rowtype;
 v_name text;
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可設定薪資' using errcode='42501'; end if;
 if p_pay_type is null or p_pay_type not in ('monthly','daily','hourly') or p_base_amount is null or p_base_amount<0 or p_base_amount<>trunc(p_base_amount) or p_effective_from is null then raise exception '薪資設定無效'; end if;
 perform 1 from public.profiles where id=p_user_id and organization_id=v_org for update;
 if not found then raise exception '找不到組織成員' using errcode='42501'; end if;
 select name into v_name from public.profiles where id=v_actor and organization_id=v_org;
 select * into v_before from public.employee_pay_settings where organization_id=v_org and user_id=p_user_id and effective_from=p_effective_from for update;
 insert into public.employee_pay_settings(organization_id,user_id,pay_type,base_amount,effective_from,note,updated_by,updated_at)
 values(v_org,p_user_id,p_pay_type,p_base_amount,p_effective_from,nullif(btrim(p_note),''),v_actor,now())
 on conflict(organization_id,user_id,effective_from) do update set pay_type=excluded.pay_type,base_amount=excluded.base_amount,note=excluded.note,updated_by=excluded.updated_by,updated_at=excluded.updated_at
 returning * into v_after;
 update public.profiles set pay_type=p_pay_type::public.pay_type where id=p_user_id and organization_id=v_org;
 if not found then raise exception '薪資類型同步失敗'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(v_org,'salary.setting',v_actor,v_name,'employee_pay_settings',v_after.id::text,case when v_before.id is null then null else to_jsonb(v_before)::text end,to_jsonb(v_after)::text,'ok');
 return v_after;
end $function$;

-- public.upsert_temporary_location(p_name text)
-- Source MD5: e42c0ccf17c887b1e541eb2bad0ce139
CREATE OR REPLACE FUNCTION public.upsert_temporary_location(p_name text)
 RETURNS TABLE(id uuid, name text, merged_into_site_id uuid, is_active boolean)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_org uuid := public.current_user_org_id();
  v_norm text := public.normalize_temporary_location_name(p_name);
begin
  if auth.uid() is null then raise exception '尚未登入'; end if;
  if v_org is null then raise exception '找不到所屬組織'; end if;
  if v_norm = '' then raise exception '請輸入地點名稱'; end if;

  return query
  select t.id, t.name, t.merged_into_site_id, t.is_active
  from public.temporary_locations t
  where t.organization_id = v_org
    and t.normalized_name = v_norm
  limit 1;

  if found then
    return;
  end if;

  begin
    insert into public.temporary_locations (
      organization_id, name, normalized_name, created_by
    )
    values (v_org, trim(p_name), v_norm, auth.uid());
  exception when unique_violation then
    null;
  end;

  return query
  select t.id, t.name, t.merged_into_site_id, t.is_active
  from public.temporary_locations t
  where t.organization_id = v_org
    and t.normalized_name = v_norm
  limit 1;
end;
$function$;

-- public.v11_billing_milestone_target()
-- Source MD5: 173727991946c9905e0478b515a2990b
CREATE OR REPLACE FUNCTION public.v11_billing_milestone_target()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare m public.billing_milestones%rowtype;
begin
 select * into m from public.billing_milestones where id=new.milestone_id for update;
 if not found or m.organization_id is distinct from new.organization_id or m.quotation_id is distinct from new.quotation_id or m.status='cancelled' then raise exception '請款節點無效或已取消'; end if;
 return new;
end $function$;

-- public.v11_guard_advance_document()
-- Source MD5: 815e1a07ca70074c605ccce942e51034
CREATE OR REPLACE FUNCTION public.v11_guard_advance_document()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare d public.billing_documents%rowtype; a public.customer_advances%rowtype;
begin
 select * into a from public.customer_advances where id=new.advance_id for update;
 if not found or a.organization_id is distinct from new.organization_id or a.status='void' then raise exception '預收款無效'; end if;
 select * into d from public.billing_documents where id=new.billing_document_id for update;
 if not found or d.organization_id is distinct from a.organization_id or d.quotation_id is distinct from a.quotation_id or d.status is distinct from 'issued' then raise exception '僅同案件正式且未作廢的請款文件可分配預收款'; end if;
 return new;
end $function$;

-- public.v11_guard_payment_dependency()
-- Source MD5: ce5db230c4da99f49121fbab91de4e4b
CREATE OR REPLACE FUNCTION public.v11_guard_payment_dependency()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare p public.customer_payments%rowtype; d public.billing_documents%rowtype;
begin
 if new.payment_id is null then return new; end if;
 select * into p from public.customer_payments where id=new.payment_id for update;
 if not found or p.organization_id is distinct from new.organization_id or p.status is distinct from 'confirmed' then
  raise exception '僅有效收款可新增分配或退款';
 end if;
 if tg_table_name='payment_allocations' then
  select * into d from public.billing_documents where id=new.billing_document_id for update;
  if not found or d.organization_id is distinct from p.organization_id or d.quotation_id is distinct from p.quotation_id or d.status is distinct from 'issued' then
   raise exception '僅同案件正式且未作廢的請款文件可分配收款';
  end if;
 elsif (to_jsonb(new)->>'quotation_id')::uuid is distinct from p.quotation_id then
  raise exception '退款必須屬於同一報價';
 end if;
 return new;
end $function$;

-- public.void_linked_receipt_payment(p_receipt uuid, p_reason text)
-- Source MD5: 50e6ce11ccd52d8e24a1e19daa4f1f6c
CREATE OR REPLACE FUNCTION public.void_linked_receipt_payment(p_receipt uuid, p_reason text)
 RETURNS receipt_payment_links
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare r public.cash_receipt_reports%rowtype;
        p public.customer_payments%rowtype;
        l public.receipt_payment_links%rowtype;
        v_reason text;
begin
 if auth.uid() is null or not public.current_user_is_boss_like()
 then raise exception '僅管理員可作廢關聯收款'; end if;
 v_reason:=nullif(btrim(p_reason),'');
 if v_reason is null then raise exception '請填寫作廢原因'; end if;
 select * into r from public.cash_receipt_reports
   where id=p_receipt and organization_id=public.current_user_org_id() for update;
 if not found then raise exception '找不到收款回報'; end if;
 select * into l from public.receipt_payment_links
   where receipt_id=r.id and organization_id=r.organization_id;
 if not found then raise exception '收款尚未建立帳務關聯'; end if;
 select * into p from public.customer_payments
   where id=l.payment_id and organization_id=r.organization_id for update;
 if not found or p.quotation_id is distinct from r.quotation_id
    or p.amount is distinct from r.amount then raise exception '收款關聯資料不一致'; end if;
 if r.status='cancelled' and p.status='void' then return l; end if;
 if r.status<>'confirmed' or p.status<>'confirmed' then
   raise exception '收款狀態不一致，請先檢查'; end if;
 if exists(select 1 from public.payment_allocations where payment_id=p.id)
    or exists(select 1 from public.customer_refunds where payment_id=p.id)
 then raise exception '已有請款分配或退款，無法作廢關聯收款'; end if;
 insert into private.receipt_payment_void_context(transaction_id,receipt_id,payment_id,actor_id)
 values(txid_current(),r.id,p.id,auth.uid());
 update public.cash_receipt_reports set status='cancelled' where id=r.id and organization_id=r.organization_id;
 update public.customer_payments set status='void' where id=p.id and organization_id=p.organization_id;
 delete from private.receipt_payment_void_context
   where transaction_id=txid_current() and receipt_id=r.id;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(r.organization_id,'receipt_payment.void',auth.uid(),
   (select name from public.profiles where id=auth.uid()),'cash_receipt',r.id::text,
   jsonb_build_object('receipt_status',r.status,'payment_status',p.status)::text,
   jsonb_build_object('receipt_status','cancelled','payment_status','void','payment_id',p.id,'reason',v_reason)::text,'ok');
 return l;
end $function$;

-- public.withdraw_org_announcement(p_id uuid)
-- Source MD5: 6724bb787746d897ea9840bea796b777
CREATE OR REPLACE FUNCTION public.withdraw_org_announcement(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id();
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '無權撤下公告' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('org-announcement:'||v_org::text,0));
 update public.org_announcements set withdrawn_at=now() where id=p_id and organization_id=v_org and withdrawn_at is null;
 if not found then raise exception '公告已撤下或不存在'; end if;
end $function$;
