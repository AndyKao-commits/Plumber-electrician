-- Restore the four supported lifecycle actions, using existing V1.1 guards.
create or replace function public.manage_billing_record(p_quote uuid,p_id uuid,p_action text,p_title text default null,p_amount numeric default null)
returns void language plpgsql security invoker set search_path=public,pg_temp as $body$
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
end $body$;
revoke all on function public.manage_billing_record(uuid,uuid,text,text,numeric) from public,anon,service_role;
grant execute on function public.manage_billing_record(uuid,uuid,text,text,numeric) to authenticated;
-- Keep existing SELECT scope. Restrictive write policies prevent direct-client role bypass.
do $policies$
declare t text;
begin
 foreach t in array array['billing_milestones','billing_documents','billing_document_items'] loop
  execute format('create policy v11_billing_manager_insert on public.%I as restrictive for insert to authenticated with check (organization_id=public.current_user_org_id() and public.current_user_role() in (''boss'',''owner'',''admin'') and public.current_user_feature_enabled(''quotes''))',t);
  execute format('create policy v11_billing_manager_update on public.%I as restrictive for update to authenticated using (organization_id=public.current_user_org_id() and public.current_user_role() in (''boss'',''owner'',''admin'') and public.current_user_feature_enabled(''quotes'')) with check (organization_id=public.current_user_org_id() and public.current_user_role() in (''boss'',''owner'',''admin'') and public.current_user_feature_enabled(''quotes''))',t);
  execute format('create policy v11_billing_manager_delete on public.%I as restrictive for delete to authenticated using (organization_id=public.current_user_org_id() and public.current_user_role() in (''boss'',''owner'',''admin'') and public.current_user_feature_enabled(''quotes''))',t);
 end loop;
end $policies$;
revoke delete,truncate on public.billing_milestones from public,anon,authenticated;
-- Serialize new documents with milestone cancellation; retain existing accepted quote guard.
create or replace function public.v11_billing_milestone_target()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $guard$
declare m public.billing_milestones%rowtype;
begin
 select * into m from public.billing_milestones where id=new.milestone_id for update;
 if not found or m.organization_id is distinct from new.organization_id or m.quotation_id is distinct from new.quotation_id or m.status='cancelled' then raise exception '請款節點無效或已取消'; end if;
 return new;
end $guard$;
revoke all on function public.v11_billing_milestone_target() from public,anon,authenticated;
create trigger zz_v11_billing_milestone_target before insert or update of milestone_id,quotation_id,organization_id on public.billing_documents for each row execute function public.v11_billing_milestone_target();
notify pgrst,'reload schema';
