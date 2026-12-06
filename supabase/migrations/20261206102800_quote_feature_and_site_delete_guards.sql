-- Match the existing effectiveFeatures() precedence, not legacy role labels.
create or replace function public.current_user_feature_enabled(p_feature text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce((select case
  when p_feature not in ('quotes','site_delete','photos') then false
  when p.role::text in ('boss','owner') or p.access_template='owner' then true
  when jsonb_typeof(p.permission_overrides->p_feature)='boolean' then (p.permission_overrides->>p_feature)::boolean
  when jsonb_typeof(p.features->p_feature)='boolean' then (p.features->>p_feature)::boolean
  when p_feature='quotes' then coalesce(p.access_template in ('admin','finance'),false)
  when p_feature='photos' then coalesce(p.access_template,'member')<>'finance'
  else false end from public.profiles p where p.id=auth.uid()),false)
$$;
revoke all on function public.current_user_feature_enabled(text) from public,anon;
grant execute on function public.current_user_feature_enabled(text) to authenticated;

-- Restrictive policies compose with existing org policies without widening grants.
create policy quotations_feature_gate on public.quotations as restrictive for all to authenticated
using (public.current_user_feature_enabled('quotes'))
with check (public.current_user_feature_enabled('quotes'));
create policy quotation_items_feature_gate on public.quotation_items as restrictive for all to authenticated
using (public.current_user_feature_enabled('quotes') and exists(select 1 from public.quotations q where q.id=quotation_items.quotation_id and q.organization_id=quotation_items.organization_id))
with check (public.current_user_feature_enabled('quotes') and exists(select 1 from public.quotations q where q.id=quotation_items.quotation_id and q.organization_id=quotation_items.organization_id));
create policy quotation_versions_feature_gate on public.quotation_versions as restrictive for all to authenticated
using (public.current_user_feature_enabled('quotes') and exists(select 1 from public.quotations q where q.id=quotation_versions.quotation_id and q.organization_id=quotation_versions.organization_id))
with check (public.current_user_feature_enabled('quotes') and exists(select 1 from public.quotations q where q.id=quotation_versions.quotation_id and q.organization_id=quotation_versions.organization_id));
-- Hard delete is not part of the quotation workflow.
create policy quotations_no_hard_delete on public.quotations as restrictive for delete to authenticated using (false);
create policy sites_delete_feature_gate on public.sites as restrictive for delete to authenticated
using (public.current_user_feature_enabled('site_delete'));
-- Preserve explicit site_delete grants in the existing history-inspection RPC.
create or replace function public.get_site_history_counts(p_site uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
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
end; $$;

-- Prevent moving an item out of a frozen quote, including by direct API.
create or replace function public.guard_quotation_item_parent()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if new.quotation_id is distinct from old.quotation_id or new.organization_id is distinct from old.organization_id then
  raise exception '報價明細不可變更所屬報價或組織';
 end if;
 return new;
end; $$;
revoke all on function public.guard_quotation_item_parent() from public,anon,authenticated;
create trigger trg_guard_quotation_item_parent before update on public.quotation_items
for each row execute function public.guard_quotation_item_parent();
notify pgrst,'reload schema';
