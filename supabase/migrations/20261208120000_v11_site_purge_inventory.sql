-- Owner-approved ERP retirement. Candidate only. Preserve core quotation data.
alter table public.quotations drop constraint if exists quotations_project_xor_repair;
update public.quotations q set project_id=s.id
from public.repair_cases r join public.sites s on s.id=r.site_id and s.organization_id=r.organization_id
where q.repair_case_id=r.id and q.organization_id=r.organization_id and q.project_id is null and q.deleted_at is null;
alter table public.quotations drop column if exists repair_case_id;
-- Historical standalone quotes remain; new quotes must belong to a real site.
create or replace function private.require_new_quote_site()
returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $quote_site$
begin
 if tg_op='INSERT' and new.project_id is null and new.deleted_at is null then
  raise exception '建立報價必須選擇工程案件';
 end if;
 if new.project_id is not null and not exists(select 1 from public.sites s where s.id=new.project_id and s.organization_id=new.organization_id) then
  raise exception '報價與工地組織不一致' using errcode='42501';
 end if;
 return new;
end $quote_site$;
revoke all on function private.require_new_quote_site() from public,anon,authenticated,service_role;
create trigger trg_require_new_quote_site before insert or update of project_id,organization_id on public.quotations for each row execute function private.require_new_quote_site();
drop function if exists public.get_site_purge_preview(uuid);
drop function if exists public.prepare_site_purge(uuid,jsonb);
drop function if exists public.purge_site_with_history(uuid,text,jsonb);
-- Explicit set, no CASCADE. Unknown external dependencies stop the migration.
drop table if exists
 public.purchases,
 public.emergency_limit_events,
 public.materials,
 public.petty_cash_accounts,
 public.petty_cash_top_up_requests,
 public.petty_cash_disbursements,
 public.petty_cash_ledger_entries,
 public.customers,
 public.customer_contacts,
 public.customer_site_links,
 public.repair_cases,
 public.repair_assignments,
 public.repair_visits,
 public.warranties,
 public.warranty_assessments,
 public.complaints,
 public.related_repair_cases,
 public.material_usages,
 public.material_units,
 public.material_serials,
 public.stock_locations,
 public.stock_balances,
 public.stock_reservations,
 public.stock_movements,
 public.suppliers
 restrict;

-- One canonical exact attachment plan for both inventory and the future
-- explicitly confirmed Storage operation. Never expose object paths through
-- the public count RPC; this private helper grants no delete permission.
create or replace function private.site_purge_media_plan(p_site_id uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $media$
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
end $media$;
revoke all on function private.site_purge_media_plan(uuid) from public,anon,authenticated,service_role;

-- Read-only dependency inventory. Not a delete plan or permission to purge.
-- Keep the legacy destructive RPCs revoked and existing deletion behavior intact.
create or replace function public.get_site_purge_inventory(p_site_id uuid)
returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp
as $inventory$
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
end $inventory$;
revoke all on function public.get_site_purge_inventory(uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_site_purge_inventory(uuid) to authenticated;
notify pgrst,'reload schema';

-- Private, exact-row deletion authorization. No client-controlled GUC or public RPC.
create table private.site_finance_purge_context (
 transaction_id bigint not null,
 actor_id uuid not null,
 organization_id uuid not null,
 site_id uuid not null,
 relation_name text not null check (relation_name in ('quotation_items','quotation_versions','billing_documents','billing_document_items','change_order_items')),
 row_id uuid not null,
 primary key(transaction_id,relation_name,row_id)
);
alter table private.site_finance_purge_context enable row level security;
revoke all on private.site_finance_purge_context from public,anon,authenticated,service_role;
create function private.site_finance_purge_allowed(p_relation text,p_id uuid,p_org uuid)
returns boolean language sql volatile security definer set search_path=pg_catalog,public,pg_temp as $scope$
 select exists(select 1 from private.site_finance_purge_context c join public.sites s on s.id=c.site_id and s.organization_id=c.organization_id
 where c.transaction_id=txid_current() and c.actor_id=auth.uid() and c.organization_id=p_org
 and c.organization_id=public.current_user_org_id() and public.current_user_is_boss_like()
 and c.relation_name=p_relation and c.row_id=p_id)
$scope$;
revoke all on function private.site_finance_purge_allowed(text,uuid,uuid) from public,anon,authenticated,service_role;
create or replace function public.protect_frozen_quotation_items()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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
$$;
revoke all on function public.protect_frozen_quotation_items() from public,anon,authenticated,service_role;
create or replace function public.protect_quotation_version_immutable()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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
$$;
revoke all on function public.protect_quotation_version_immutable() from public,anon,authenticated,service_role;
create or replace function public.protect_issued_billing_document()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $billing_guard$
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
end $billing_guard$;
revoke all on function public.protect_issued_billing_document() from public,anon,authenticated,service_role;
create or replace function public.protect_issued_billing_items()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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
$$;
revoke all on function public.protect_issued_billing_items() from public,anon,authenticated,service_role;
create or replace function public.protect_accepted_change_order_items()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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
$$;
revoke all on function public.protect_accepted_change_order_items() from public,anon,authenticated,service_role;

-- Database-first attachment cleanup receipt. No scheduled job, queue, or
-- automatic replay. A path is never reusable once its business references
-- have been deleted. No FK to sites: the site is removed atomically.
create table private.site_purge_media_cleanup (
 site_id uuid not null,
 site_name text not null,
 organization_id uuid not null,
 actor_id uuid not null,
 storage_path text primary key,
 object_id uuid not null,
 object_version text,
 requested_at timestamptz not null default now(),
 confirmed_at timestamptz
);
alter table private.site_purge_media_cleanup enable row level security;
revoke all on private.site_purge_media_cleanup from public,anon,authenticated,service_role;

create function public.site_purge_path_reserved(p_path text) returns boolean
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $reserved$
 select exists(select 1 from private.site_purge_media_cleanup c
  where c.storage_path=p_path and c.organization_id=public.current_user_org_id())
$reserved$;
revoke all on function public.site_purge_path_reserved(text) from public,anon,authenticated,service_role;
grant execute on function public.site_purge_path_reserved(text) to authenticated;

-- Only a current authorized manager may remove the exact committed object;
-- never permit removal if another business reference or replacement exists.
create function public.site_purge_cleanup_allowed(p_path text) returns boolean
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $allowed$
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
$allowed$;
revoke all on function public.site_purge_cleanup_allowed(text) from public,anon,authenticated,service_role;
grant execute on function public.site_purge_cleanup_allowed(text) to authenticated;

-- Do not change the normal photo guards or allow generic file deletion.
drop policy if exists site_photos_read_guard on storage.objects;
create policy site_photos_read_guard on storage.objects as restrictive for select to authenticated
using(bucket_id<>'site-photos' or case when public.site_purge_path_reserved(name)
 then public.site_purge_cleanup_allowed(name) else public.photo_path_allowed(name,false) end);
drop policy if exists site_photos_delete_guard on storage.objects;
create policy site_photos_delete_guard on storage.objects as restrictive for delete to authenticated
using(bucket_id<>'site-photos' or case when public.site_purge_path_reserved(name)
 then public.site_purge_cleanup_allowed(name) else public.photo_path_allowed(name,true) end);
drop policy if exists v11_photo_delete_intent on storage.objects;
create policy v11_photo_delete_intent on storage.objects as restrictive for delete to authenticated
using(bucket_id<>'site-photos' or case when public.site_purge_path_reserved(name)
 then public.site_purge_cleanup_allowed(name) else public.construction_photo_remove_allowed(name) end);
create policy v11_site_purge_reserved_no_upload on storage.objects as restrictive for insert to authenticated
with check(bucket_id<>'site-photos' or not public.site_purge_path_reserved(name));

-- Applies to both authenticated and service-role metadata writers. Existing
-- finance/report guards still reject unregistered/deleting attachments.
create function private.guard_site_purge_reserved_photo() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $guard$
begin
 if exists(select 1 from private.site_purge_media_cleanup c where c.storage_path=new.storage_path) then
  raise exception '已刪除案件的附件路徑不可重新使用' using errcode='42501';
 end if;
 return new;
end $guard$;
revoke all on function private.guard_site_purge_reserved_photo() from public,anon,authenticated,service_role;
create trigger trg_site_purge_reserved_photo before insert or update of storage_path on public.photo_uploads
for each row execute function private.guard_site_purge_reserved_photo();

-- The site need not exist; authorization is based on committed cleanup
-- receipts and current organization/role. Return only this site's paths.
create function public.get_site_purge_cleanup(p_site_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $cleanup$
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
end $cleanup$;
revoke all on function public.get_site_purge_cleanup(uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_site_purge_cleanup(uuid) to authenticated;

create function public.confirm_site_purge_cleanup(p_site_id uuid) returns integer
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $confirm$
declare v_org uuid:=public.current_user_org_id(); v_rows jsonb; v_count integer;
begin
 v_rows:=public.get_site_purge_cleanup(p_site_id);
 perform 1 from private.site_purge_media_cleanup c where c.site_id=p_site_id and c.organization_id=v_org order by c.storage_path for update;
 if exists(select 1 from private.site_purge_media_cleanup c where c.site_id=p_site_id and c.organization_id=v_org and c.confirmed_at is null
  and (exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=c.storage_path)
   or exists(select 1 from public.photo_uploads p where p.storage_path=c.storage_path)
   or exists(select 1 from public.expense_reports e where e.receipt_photo_path=c.storage_path)
   or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=c.storage_path)
   or exists(select 1 from public.employee_advances a where a.receipt_photo_path=c.storage_path)))
 then raise exception '附件尚未確認清除，請人工核對'; end if;
 update private.site_purge_media_cleanup set confirmed_at=now()
 where site_id=p_site_id and organization_id=v_org and confirmed_at is null;
 get diagnostics v_count=row_count;
 if v_count>0 then
  insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
  select v_org,'site.media_cleanup',auth.uid(),p.name,'site',p_site_id::text,jsonb_build_object('confirmed_count',v_count)::text,'ok'
  from public.profiles p where p.id=auth.uid() and p.organization_id=v_org;
 end if;
 return v_count;
end $confirm$;
revoke all on function public.confirm_site_purge_cleanup(uuid) from public,anon,authenticated,service_role;
grant execute on function public.confirm_site_purge_cleanup(uuid) to authenticated;
-- Read-only list for future manual recovery UI. It does not initiate deletion.
create function public.list_pending_site_purge_cleanups() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $pending$
declare v_org uuid:=public.current_user_org_id(); v_result jsonb;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false)
 or not coalesce(public.current_user_feature_enabled('site_delete'),false)
 then raise exception '無權查閱待清除附件' using errcode='42501'; end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.requested_at,x.site_id),'[]'::jsonb) into v_result
 from (select c.site_id,min(c.site_name) as site_name,min(c.requested_at) as requested_at,count(*) as pending_count
 from private.site_purge_media_cleanup c where c.organization_id=v_org and c.confirmed_at is null group by c.site_id) x;
 return v_result;
end $pending$;
revoke all on function public.list_pending_site_purge_cleanups() from public,anon,authenticated,service_role;
grant execute on function public.list_pending_site_purge_cleanups() to authenticated;
notify pgrst,'reload schema';

-- Reject stale site selections from an event that had read an old draft.
-- The existing LINE lease guards whole-event concurrency; this is a final
-- database integrity check for non-FK JSON references.
create function private.guard_line_draft_site_exists() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $draft_site$
begin
 if new.flow_type in ('purchase','photo_upload') and new.flow_status in ('collecting','awaiting_confirmation','processing','paused')
 and coalesce(new.draft_payload->>'misc','false')='false'
 and nullif(new.draft_payload->>'siteId','') is not null then
  if not exists(select 1 from public.sites s where s.id::text=new.draft_payload->>'siteId' and s.organization_id=new.organization_id) then
   raise exception '工地已刪除或無權存取，請重新選擇' using errcode='42501';
  end if;
 end if;
 return new;
end $draft_site$;
revoke all on function private.guard_line_draft_site_exists() from public,anon,authenticated,service_role;
create trigger trg_guard_line_draft_site_exists before insert or update of draft_payload,flow_status on public.line_flow_drafts
for each row execute function private.guard_line_draft_site_exists();

-- Internal transaction building block only: no authenticated/public/service
-- EXECUTE grant, no frontend integration. It intentionally fails closed for
-- every nonzero unsupported path. Do not deploy as a complete purge API.
create or replace function private.purge_site_field_only_atomic(
 p_site_id uuid,p_confirm_name text,p_expected_inventory jsonb
) returns uuid language plpgsql security definer set search_path=pg_catalog,public,pg_temp
as $purge$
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
end $purge$;
revoke all on function private.purge_site_field_only_atomic(uuid,text,jsonb) from public,anon,authenticated,service_role;

-- V1.1 confirmed full-purge endpoint. The helper rechecks identity, role,
-- explicit feature, account, organization, name and complete current inventory
-- under transaction locks. No service-role grant and no legacy bypass.
create function public.delete_site_permanently(p_site_id uuid,p_confirm_name text,p_expected_inventory jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $full_purge$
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
end $full_purge$;
revoke all on function public.delete_site_permanently(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.delete_site_permanently(uuid,text,jsonb) to authenticated;
notify pgrst,'reload schema';

-- Retire the old unlink/soft-delete API. Individual feature grants retain
-- a confirmed empty-site operation, never the manager's sensitive inventory.
revoke all on function public.delete_site_atomic(uuid) from public,anon,authenticated,service_role;

create function public.get_empty_site_delete_preview(p_site_id uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $empty_preview$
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
end $empty_preview$;
revoke all on function public.get_empty_site_delete_preview(uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_empty_site_delete_preview(uuid) to authenticated;

create function public.delete_empty_site_confirmed(p_site_id uuid,p_confirm_name text,p_expected_inventory jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $empty_delete$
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
end $empty_delete$;
revoke all on function public.delete_empty_site_confirmed(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.delete_empty_site_confirmed(uuid,text,jsonb) to authenticated;
notify pgrst,'reload schema';

create function private.temporary_location_media_plan(p_temp_id uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $media$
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
end $media$;
revoke all on function private.temporary_location_media_plan(uuid) from public,anon,authenticated,service_role;

-- Temporary location and its own field-finance records form one deletion scope.
create or replace function public.get_temporary_location_delete_preview(p_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $temp$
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
end $temp$;
create or replace function public.delete_temporary_location_confirmed(p_id uuid,p_preview jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $temp$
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
end $temp$;
revoke all on function public.get_temporary_location_delete_preview(uuid),public.delete_temporary_location_confirmed(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.get_temporary_location_delete_preview(uuid),public.delete_temporary_location_confirmed(uuid,jsonb) to authenticated;
create policy v11_temporary_location_no_direct_delete on public.temporary_locations as restrictive for delete to authenticated using(false);
notify pgrst,'reload schema';

-- Independent attendance deletion. Salary is a separate business record:
-- the daily-wage source is employee/date, not an attendance-row foreign key.
create function public.get_attendance_delete_preview(p_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $att_preview$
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
end $att_preview$;

create function public.delete_attendance_confirmed(p_id uuid,p_preview jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $att_delete$
declare v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid(); v_current jsonb; v_locations uuid[]; v_corrections uuid[];
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可刪除出勤' using errcode='42501'; end if;
 lock table public.attendance,public.attendance_corrections,public.location_checkins,public.salary_entries in share row exclusive mode nowait;
 perform 1 from public.attendance where id=p_id and organization_id=v_org for update;
 if not found then raise exception '找不到出勤紀錄' using errcode='42501'; end if;
 v_current:=public.get_attendance_delete_preview(p_id);
 if p_preview is distinct from v_current then raise exception '出勤關聯已變更，請重新確認'; end if;
 -- Only known children can be removed. Do not allow an unexpected FK cascade.
 if exists(select 1 from pg_constraint k
 join pg_class child on child.oid=k.conrelid join pg_namespace n on n.oid=child.relnamespace
 left join pg_attribute col on col.attrelid=k.conrelid and col.attnum=k.conkey[1]
 left join pg_attribute parentcol on parentcol.attrelid=k.confrelid and parentcol.attnum=k.confkey[1]
 where k.contype='f' and k.confrelid in ('public.attendance'::regclass,'public.attendance_corrections'::regclass,'public.location_checkins'::regclass)
 and not (k.confrelid='public.attendance'::regclass and n.nspname='public'
 and cardinality(k.conkey)=1 and cardinality(k.confkey)=1 and parentcol.attname='id' and col.attname='attendance_id'
 and child.relname in ('attendance_corrections','location_checkins')))
 then raise exception '存在未確認的出勤關聯，未執行刪除'; end if;
 select coalesce(array_agg(id),array[]::uuid[]) into v_locations from public.location_checkins where attendance_id=p_id;
 select coalesce(array_agg(id),array[]::uuid[]) into v_corrections from public.attendance_corrections where attendance_id=p_id;
 delete from public.location_checkins where organization_id=v_org and id=any(v_locations);
 delete from public.attendance_corrections where organization_id=v_org and id=any(v_corrections);
 delete from public.attendance where organization_id=v_org and id=p_id;
 if not found then raise exception '出勤刪除未確認'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select v_org,'attendance.delete',v_actor,name,'attendance',p_id::text,(v_current||jsonb_build_object('locationIds',v_locations,'correctionIds',v_corrections))::text,'ok'
 from public.profiles where id=v_actor and organization_id=v_org;
 if not found then raise exception '出勤刪除稽核失敗'; end if;
 return v_current;
end $att_delete$;
revoke all on function public.get_attendance_delete_preview(uuid),public.delete_attendance_confirmed(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.get_attendance_delete_preview(uuid),public.delete_attendance_confirmed(uuid,jsonb) to authenticated;
create policy v11_attendance_no_direct_delete on public.attendance as restrictive for delete to authenticated using(false);
notify pgrst,'reload schema';

-- A deliberate permanent deletion must not recreate the same automatic daily wage.
-- Store only the employee/date exclusion, never the removed business record.
create table private.deleted_daily_wage_dates (
 organization_id uuid not null,
 user_id uuid not null,
 attendance_date date not null,
 primary key(organization_id,user_id,attendance_date)
);
revoke all on private.deleted_daily_wage_dates from public,anon,authenticated,service_role;
alter table private.deleted_daily_wage_dates enable row level security;
create function public.list_deleted_daily_wage_dates(p_employee uuid,p_year int,p_month int)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $deleted_dates$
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
end $deleted_dates$;
revoke all on function public.list_deleted_daily_wage_dates(uuid,int,int) from public,anon,authenticated,service_role;
grant execute on function public.list_deleted_daily_wage_dates(uuid,int,int) to authenticated;
create function private.guard_deleted_daily_wage()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $daily_guard$
begin
 if new.source='attendance_daily' and new.category='base' and new.attendance_date is not null then
  if not pg_try_advisory_xact_lock(hashtextextended(new.organization_id::text||':'||new.user_id::text||':'||new.period_year::text||':'||new.period_month::text,0)) then
   raise exception '此成員薪資結算處理中，請稍後再操作' using errcode='55P03';
  end if;
  if exists(select 1 from private.deleted_daily_wage_dates d where d.organization_id=new.organization_id and d.user_id=new.user_id and d.attendance_date=new.attendance_date)
  then raise exception '此日期日薪已由管理員刪除（deleted_daily_wage_dates_pkey）' using errcode='23505'; end if;
 end if;
 return new;
end $daily_guard$;
revoke all on function private.guard_deleted_daily_wage() from public,anon,authenticated,service_role;
create trigger zz_guard_deleted_daily_wage before insert on public.salary_entries for each row execute function private.guard_deleted_daily_wage();

-- Salary entries, payments and statement versions are independently deletable.
-- Historical statement snapshots are not rewritten as a side effect.
create function public.get_salary_delete_preview(p_kind text,p_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $salary_preview$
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
end $salary_preview$;
create function public.delete_salary_confirmed(p_kind text,p_id uuid,p_preview jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $salary_delete$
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
end $salary_delete$;
revoke all on function public.get_salary_delete_preview(text,uuid),public.delete_salary_confirmed(text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.get_salary_delete_preview(text,uuid),public.delete_salary_confirmed(text,uuid,jsonb) to authenticated;
create policy v11_salary_entry_no_direct_delete on public.salary_entries as restrictive for delete to authenticated using(false);
create policy v11_salary_payment_no_direct_delete on public.salary_payments as restrictive for delete to authenticated using(false);
create policy v11_salary_correction_no_direct_delete on public.salary_entry_corrections as restrictive for delete to authenticated using(false);
notify pgrst,'reload schema';

-- A correction request is independently deletable, without rolling back approved attendance.
create function public.get_attendance_correction_delete_preview(p_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $correction_preview$
declare v_org uuid:=public.current_user_org_id(); c public.attendance_corrections%rowtype; v_name text;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可刪除補打卡' using errcode='42501'; end if;
 select * into c from public.attendance_corrections where id=p_id and organization_id=v_org;
 if not found then raise exception '找不到補打卡申請' using errcode='42501'; end if;
 select name into v_name from public.profiles where id=c.user_id and organization_id=v_org;
 if not found then raise exception '申請人組織不一致' using errcode='42501'; end if;
 return jsonb_build_object('id',p_id,'name',v_name,'clockIn',c.proposed_clock_in_at,'status',c.status,'revision',md5(to_jsonb(c)::text));
end $correction_preview$;
create function public.delete_attendance_correction_confirmed(p_id uuid,p_preview jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $correction_delete$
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
end $correction_delete$;
revoke all on function public.get_attendance_correction_delete_preview(uuid),public.delete_attendance_correction_confirmed(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.get_attendance_correction_delete_preview(uuid),public.delete_attendance_correction_confirmed(uuid,jsonb) to authenticated;
create policy v11_attendance_correction_no_direct_delete on public.attendance_corrections as restrictive for delete to authenticated using(false);
notify pgrst,'reload schema';

-- Independent finance deletion selects exact business IDs, never an entire location.
create function private.field_finance_media_plan(p_expense_ids uuid[],p_receipt_ids uuid[],p_advance_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $media$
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
end $media$;

revoke all on function private.field_finance_media_plan(uuid[],uuid[],uuid[]) from public,anon,authenticated,service_role;
create function private.field_finance_delete_scope(p_kind text,p_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $scope$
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
end $scope$;
revoke all on function private.field_finance_delete_scope(text,uuid) from public,anon,authenticated,service_role;
create function public.get_field_finance_delete_preview(p_kind text,p_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $preview$
declare s jsonb:=private.field_finance_delete_scope(p_kind,p_id);
begin
 return (s-'related'-'media')||jsonb_build_object('revision',md5(s::text),
 'attachmentCount',(select count(*) from jsonb_array_elements(s->'media'->'paths') x where x->>'disposition'='eligible'),
 'sharedAttachmentCount',(select count(*) from jsonb_array_elements(s->'media'->'paths') x where x->>'disposition'='preserve_shared'));
end $preview$;
revoke all on function public.get_field_finance_delete_preview(text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_field_finance_delete_preview(text,uuid) to authenticated;
notify pgrst,'reload schema';

create function public.delete_field_finance_confirmed(p_kind text,p_id uuid,p_preview jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $delete$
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
end $delete$;
revoke all on function public.delete_field_finance_confirmed(text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.delete_field_finance_confirmed(text,uuid,jsonb) to authenticated;
notify pgrst,'reload schema';

-- Independent billing preview: exact document or milestone, not whole site.
create function private.billing_delete_scope(p_kind text,p_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $scope$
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
end $scope$;
revoke all on function private.billing_delete_scope(text,uuid) from public,anon,authenticated,service_role;
create function public.get_billing_delete_preview(p_kind text,p_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $preview$
declare s jsonb:=private.billing_delete_scope(p_kind,p_id);
begin
 return (s-'record'-'related')||jsonb_build_object('revision',md5(s::text));
end $preview$;
revoke all on function public.get_billing_delete_preview(text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_billing_delete_preview(text,uuid) to authenticated;
notify pgrst,'reload schema';

-- Confirm and delete only the selected billing scope. Keep the cash events.
create function public.delete_billing_confirmed(p_kind text,p_id uuid,p_preview jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $delete$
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
end $delete$;
revoke all on function public.delete_billing_confirmed(text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.delete_billing_confirmed(text,uuid,jsonb) to authenticated;
notify pgrst,'reload schema';

-- Individual exported quote versions may be explicitly removed by an authorized
-- manager. This does not alter the live quotation or surviving versions.
create function public.get_quote_version_delete_preview(p_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $preview$
declare v_org uuid:=public.current_user_org_id(); v public.quotation_versions%rowtype; q public.quotations%rowtype;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) or not coalesce(public.current_user_feature_enabled('quotes'),false)
 then raise exception '無權永久刪除報價版本' using errcode='42501'; end if;
 select * into v from public.quotation_versions where id=p_id and organization_id=v_org;
 if not found then raise exception '找不到報價版本' using errcode='42501'; end if;
 select * into q from public.quotations where id=v.quotation_id and organization_id=v_org;
 if not found or not exists(select 1 from public.sites where id=q.project_id and organization_id=v_org) then raise exception '報價案件關聯不一致'; end if;
 return jsonb_build_object('id',v.id,'quotationId',q.id,'siteId',q.project_id,'version',v.version_no,'description',q.title,'revision',md5(to_jsonb(v)::text));
end $preview$;
create function public.delete_quote_version_confirmed(p_id uuid,p_preview jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $delete$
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
end $delete$;
revoke all on function public.get_quote_version_delete_preview(uuid),public.delete_quote_version_confirmed(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.get_quote_version_delete_preview(uuid),public.delete_quote_version_confirmed(uuid,jsonb) to authenticated;
notify pgrst,'reload schema';

-- Quote-only scope. Field cash events survive: unlink their quotation and
-- accounting representation, retaining the original receipt and evidence.
create function private.quote_delete_scope(p_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $scope$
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
end $scope$;
revoke all on function private.quote_delete_scope(uuid) from public,anon,authenticated,service_role;
create function public.get_quote_delete_preview(p_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $preview$
declare s jsonb:=private.quote_delete_scope(p_id);
begin
 return (s-'record'-'related')||jsonb_build_object('revision',md5(s::text),
 'relatedCount',jsonb_array_length(s->'related'));
end $preview$;
revoke all on function public.get_quote_delete_preview(uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_quote_delete_preview(uuid) to authenticated;
notify pgrst,'reload schema';

create function public.delete_quote_confirmed(p_id uuid,p_preview jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $delete$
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
end $delete$;
revoke all on function public.delete_quote_confirmed(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.delete_quote_confirmed(uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
