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
 return jsonb_build_object('site_id',p_site_id,'site_name',v_name,
  'fk_paths',v_paths,'exact_site_href_notices',v_notices,
  'salary_statements_referencing_site_entries',v_statements,
  'max_fk_depth',3,'inventory_only',true,'storage_verified',false);
end $inventory$;
revoke all on function public.get_site_purge_inventory(uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_site_purge_inventory(uuid) to authenticated;
notify pgrst,'reload schema';
