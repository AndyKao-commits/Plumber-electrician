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
 v_cross_finance bigint;
 v_drafts bigint;
 v_other_href bigint;
 v_field_fingerprint text;
 v_finance_fingerprint text;
 v_finance_review jsonb;
begin
 -- Counts may include sensitive finance and salary information. An individual
 -- site_delete grant alone does not authorize disclosure of those counts.
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then
  raise exception '僅管理員可查閱完整案件關聯' using errcode='42501';
 end if;
 select name into v_name from public.sites where id=p_site_id and organization_id=v_org;
 if not found then raise exception '找不到工地或無權查閱' using errcode='42501'; end if;

 -- Enumerate actual single-column FK paths, not user-supplied SQL. Only public
 -- relations, up to three hops, with cycle prevention. Counts are per path:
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
  where p.depth<3 and not e.child=any(p.visited)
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
 with
 site_expenses as (select id,receipt_photo_path from public.expense_reports where organization_id=v_org and site_id=p_site_id),
 site_receipts as (select r.id,r.proof_photo_path from public.cash_receipt_reports r
   where r.organization_id=v_org and (r.site_id=p_site_id or exists(select 1 from public.quotations q where q.id=r.quotation_id and q.organization_id=v_org and q.project_id=p_site_id))),
 site_advances as (select a.id,a.receipt_photo_path from public.employee_advances a where a.organization_id=v_org
   and (a.site_id=p_site_id or exists(select 1 from site_expenses e where e.id=a.expense_report_id))),
 site_batches as (select d.cash_submission_batch_id as batch_id,d.profile_id from public.line_flow_drafts d
   where d.organization_id=v_org and d.cash_submission_batch_id is not null
   and (exists(select 1 from site_expenses e where e.id::text=d.cash_submission_result->>'id')
     or exists(select 1 from site_receipts r where r.id::text=d.cash_submission_result->>'id'))),
 raw_paths as (
   select storage_path as path from public.photo_uploads where organization_id=v_org and site_id=p_site_id
   union all select p.storage_path from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where r.organization_id=v_org and r.site_id=p_site_id
   union all select receipt_photo_path from site_expenses
   union all select proof_photo_path from site_receipts
   union all select receipt_photo_path from site_advances
   union all select p.storage_path from public.photo_uploads p join site_batches b on b.batch_id=p.batch_id and b.profile_id=p.uploaded_by where p.organization_id=v_org
 ),
 paths as (select distinct path from raw_paths where nullif(btrim(path),'') is not null),
 classified as (
   select x.path,
    exists(select 1 from storage.objects o where o.bucket_id='site-photos' and o.name=x.path) as catalog_present,
    split_part(x.path,'/',1) is distinct from v_org::text as invalid_org_prefix,
    (exists(select 1 from public.photo_uploads p where p.storage_path=x.path and (p.organization_id is distinct from v_org or (p.site_id is not null and p.site_id<>p_site_id)))
     or (select count(*) from public.photo_uploads p where p.storage_path=x.path)>1
     or exists(select 1 from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where p.storage_path=x.path and (r.organization_id is distinct from v_org or r.site_id is distinct from p_site_id))
     or exists(select 1 from public.expense_reports e where e.receipt_photo_path=x.path and not exists(select 1 from site_expenses s where s.id=e.id))
     or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=x.path and not exists(select 1 from site_receipts s where s.id=r.id))
     or exists(select 1 from public.employee_advances a where a.receipt_photo_path=x.path and not exists(select 1 from site_advances s where s.id=a.id))
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.cash_submission_batch_id=p.batch_id and d.profile_id=p.uploaded_by and d.organization_id=p.organization_id
       where p.storage_path=x.path and d.cash_submission_result is not null
       and not exists(select 1 from site_batches b where b.batch_id=p.batch_id and b.profile_id=p.uploaded_by and p.organization_id=v_org))
    ) as shared_or_conflicting
   from paths x
 )
 select jsonb_build_object('known_distinct_paths',count(*),
   'catalog_present',count(*) filter(where catalog_present),
   'catalog_missing',count(*) filter(where not catalog_present),
   'invalid_org_prefix',count(*) filter(where invalid_org_prefix),
   'shared_or_conflicting',count(*) filter(where shared_or_conflicting),
   'submitted_line_batches',(select count(distinct batch_id) from site_batches))
 into v_media from classified;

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
 return jsonb_build_object('site_id',p_site_id,'site_name',v_name,
  'finance_scope_fingerprint',v_finance_fingerprint,'finance_retention_review_counts',v_finance_review,
  'known_attachment_inventory',v_media,'cross_site_finance_links',v_cross_finance,
  'shared_or_unresolved_salary_statements',v_shared_statements,
  'known_site_line_drafts',v_drafts,'other_site_href_notices',v_other_href,
  'field_scope_fingerprint',v_field_fingerprint,
  'fk_paths',v_paths,'exact_site_href_notices',v_notices,
  'salary_statements_referencing_site_entries',v_statements,
  'max_fk_depth',3,'inventory_only',true,'storage_verified',false);
end $inventory$;
revoke all on function public.get_site_purge_inventory(uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_site_purge_inventory(uuid) to authenticated;
notify pgrst,'reload schema';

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
 v_quote_ids uuid[];
 v_bill_ids uuid[];
 v_change_ids uuid[];
 v_expense_ids uuid[];
 v_receipt_ids uuid[];
 v_advance_ids uuid[];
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
 lock table public.notices,public.line_flow_drafts in share row exclusive mode nowait;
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
 select coalesce(array_agg(id),array[]::uuid[]) into v_quote_ids from public.quotations where project_id=p_site_id;
 select coalesce(array_agg(id),array[]::uuid[]) into v_bill_ids from public.billing_documents where quotation_id=any(v_quote_ids);
 select coalesce(array_agg(id),array[]::uuid[]) into v_change_ids from public.change_orders where quotation_id=any(v_quote_ids);
 select coalesce(array_agg(id),array[]::uuid[]) into v_expense_ids from public.expense_reports where site_id=p_site_id;
 select coalesce(array_agg(id),array[]::uuid[]) into v_receipt_ids from public.cash_receipt_reports where site_id=p_site_id or quotation_id=any(v_quote_ids);
 select coalesce(array_agg(id),array[]::uuid[]) into v_advance_ids from public.employee_advances where site_id=p_site_id;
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
 v_current:=public.get_site_purge_inventory(p_site_id);
 if p_expected_inventory is null or p_expected_inventory is distinct from v_current then raise exception '案件關聯已變更，請重新預覽'; end if;
 -- This incomplete route never clears formal records merely because a manager
 -- requested deletion. A separate retention-review gate remains necessary.
 if exists(select 1 from jsonb_each_text(v_current->'finance_retention_review_counts') x where x.value::bigint>0)
 or exists(select 1 from public.quotations q where q.id=any(v_quote_ids) and
   (q.status::text<>'draft' or q.workflow_status is distinct from 'editing' or q.frozen or q.current_version<>0 or q.last_exported_at is not null or q.published_at is not null or q.repair_case_id is not null))
 or exists(select 1 from public.billing_milestones where quotation_id=any(v_quote_ids) and status not in ('planned','cancelled'))
 or exists(select 1 from public.change_orders where id=any(v_change_ids) and status<>'draft')
 or exists(select 1 from public.employee_advances where expense_report_id=any(v_expense_ids))
 or exists(select 1 from public.cash_receipt_reports where id=any(v_receipt_ids) and
   ((site_id is not null and site_id<>p_site_id) or (quotation_id is not null and not quotation_id=any(v_quote_ids))))
 or (v_current->>'cross_site_finance_links')::bigint>0
 then raise exception '案件有待確認保留或共用帳務，未執行任何刪除'; end if;
 if exists(select 1 from jsonb_array_elements(v_current->'fk_paths') x
   where (x->>'count')::bigint>0 and x->>'path' not in (
    'site_members.site_id','site_defects.site_id','daily_logs.site_id',
    'daily_logs.site_id -> daily_log_versions.daily_log_id',
    'construction_reports.site_id','location_checkins.site_id',
    'quotations.project_id','quotations.project_id -> quotation_items.quotation_id',
    'quotations.project_id -> billing_milestones.quotation_id',
    'quotations.project_id -> billing_documents.quotation_id',
    'quotations.project_id -> billing_milestones.quotation_id -> billing_documents.milestone_id',
    'quotations.project_id -> billing_documents.quotation_id -> billing_document_items.billing_document_id',
    'quotations.project_id -> change_orders.quotation_id',
    'quotations.project_id -> change_orders.quotation_id -> change_order_items.change_order_id',
    'expense_reports.site_id','cash_receipt_reports.site_id','quotations.project_id -> cash_receipt_reports.quotation_id',
    'employee_advances.site_id'))
  or (v_current->'known_attachment_inventory'->>'known_distinct_paths')::bigint>0
  or (v_current->>'known_site_line_drafts')::bigint>0
  or (v_current->>'other_site_href_notices')::bigint>0
  or exists(select 1 from public.construction_reports where site_id=p_site_id and photo_upload_id is not null)
 then raise exception '案件含尚未整合的關聯，未執行任何刪除'; end if;
 -- Explicit deletion order: no bypass of immutable version/document/item
 -- guards, no unlink fallback, no deletion of unsupported money transactions.
 -- All DML including site deletion and audit shares the same transaction.
 delete from public.billing_document_items where organization_id=v_org and billing_document_id=any(v_bill_ids);
 delete from public.billing_documents where organization_id=v_org and id=any(v_bill_ids);
 delete from public.billing_milestones where organization_id=v_org and quotation_id=any(v_quote_ids);
 delete from public.change_order_items where organization_id=v_org and change_order_id=any(v_change_ids);
 delete from public.change_orders where organization_id=v_org and id=any(v_change_ids);
 delete from public.quotation_items where organization_id=v_org and quotation_id=any(v_quote_ids);
 delete from public.cash_receipt_reports where organization_id=v_org and id=any(v_receipt_ids);
 delete from public.employee_advances where organization_id=v_org and id=any(v_advance_ids);
 delete from public.expense_reports where organization_id=v_org and id=any(v_expense_ids);
 delete from public.quotations where organization_id=v_org and id=any(v_quote_ids);
 -- Keep shared attendance, user accounts and company settings intact.
 delete from public.notices where organization_id=v_org and href='/sites/'||p_site_id::text;
 delete from public.location_checkins where organization_id=v_org and site_id=p_site_id;
 delete from public.construction_reports where organization_id=v_org and site_id=p_site_id;
 delete from public.daily_log_versions v using public.daily_logs l where v.daily_log_id=l.id and l.organization_id=v_org and l.site_id=p_site_id and v.organization_id=v_org;
 delete from public.daily_logs where organization_id=v_org and site_id=p_site_id;
 delete from public.site_defects where organization_id=v_org and site_id=p_site_id;
 delete from public.site_members where organization_id=v_org and site_id=p_site_id;
 delete from public.sites where organization_id=v_org and id=p_site_id;
 if not found then raise exception '案件未確認刪除'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 values(v_org,'site.delete',v_actor,v_actor_name,'site',p_site_id::text,
 (v_current||jsonb_build_object('deleted_quote_ids',v_quote_ids,'deleted_billing_ids',v_bill_ids,'deleted_change_order_ids',v_change_ids,
 'deleted_expense_ids',v_expense_ids,'deleted_receipt_ids',v_receipt_ids,'deleted_advance_ids',v_advance_ids))::text,'ok');
 return p_site_id;
end $purge$;
revoke all on function private.purge_site_field_only_atomic(uuid,text,jsonb) from public,anon,authenticated,service_role;
