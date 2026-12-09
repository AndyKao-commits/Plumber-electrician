-- All database changes for a site deletion commit together. No SQL writes to
-- storage.objects and no external Storage calls: evidence-bearing sites remain
-- intact and can be closed instead. Never run a fallback series of client writes.
create or replace function public.delete_site_atomic(p_site_id uuid)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $site_delete$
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
end $site_delete$;
revoke all on function public.delete_site_atomic(uuid) from public,anon;
grant execute on function public.delete_site_atomic(uuid) to authenticated;
-- Direct client deletes bypass the above checks and must not be available.
revoke delete on public.sites from public,anon,authenticated;
create policy v11_sites_no_direct_delete on public.sites as restrictive for delete to authenticated using(false);
notify pgrst,'reload schema';
