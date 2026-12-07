-- One authoritative submission per LINE draft, with durable result for explicit
-- confirmation of uncertain responses. No offline queue or automatic resend.
alter table public.line_flow_drafts add column if not exists cash_atomic_ready boolean not null default false;
alter table public.line_flow_drafts alter column cash_atomic_ready set default true;
alter table public.line_flow_drafts add column if not exists cash_submission_result jsonb;
alter table public.line_flow_drafts add column if not exists cash_submission_batch_id uuid;
create unique index if not exists line_cash_submission_batch_unique on public.line_flow_drafts(cash_submission_batch_id) where cash_submission_batch_id is not null;

-- Preserve all receipts in a submitted batch as finance evidence; the existing
-- first-photo field remains the primary attachment. Do not reclassify old rows.
create or replace function public.photo_path_is_finance(p_path text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $finance$
 select coalesce(split_part(p_path,'/',3) like 'receipt-%',false)
 or exists(select 1 from public.photo_uploads p where p.storage_path=p_path and p.source='app-receipt')
 or exists(select 1 from public.expense_reports e where e.receipt_photo_path=p_path)
 or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=p_path)
 or exists(select 1 from public.employee_advances a where a.receipt_photo_path=p_path)
 or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d
 on d.cash_submission_batch_id=p.batch_id and d.organization_id=p.organization_id and d.profile_id=p.uploaded_by
 where p.storage_path=p_path and d.cash_submission_result is not null)
$finance$;

create or replace function public.submit_line_cash_atomic(p_draft_id uuid,p_org uuid,p_user uuid,p_line_user_id text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $cash$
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
end $cash$;
revoke all on function public.submit_line_cash_atomic(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.submit_line_cash_atomic(uuid,uuid,uuid,text) to service_role;
notify pgrst,'reload schema';
