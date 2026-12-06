create or replace function public.get_site_history_counts(p_site uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; n bigint; result jsonb:='{}';
begin
 if auth.uid() is null or not coalesce(public.current_user_feature_enabled('site_delete'),false) then raise exception '無權檢查案件刪除'; end if;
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
revoke all on function public.get_site_history_counts(uuid) from public,anon;
grant execute on function public.get_site_history_counts(uuid) to authenticated;
notify pgrst,'reload schema';
