-- Prevent destructive cascades and history unlinking, even for direct API calls.
create or replace function public.assert_empty_site_before_delete()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; v_has boolean;
begin
 -- All actual foreign-key relationships except the membership mapping.
 for r in
  select ns.nspname as schema_name, c.relname as table_name, a.attname as column_name
  from pg_constraint k join pg_class c on c.oid=k.conrelid
  join pg_namespace ns on ns.oid=c.relnamespace
  join pg_attribute a on a.attrelid=c.oid and a.attnum=k.conkey[1]
  where k.contype='f' and k.confrelid='public.sites'::regclass
    and ns.nspname='public' and cardinality(k.conkey)=1 and c.relname <> 'site_members'
 loop
  execute format('select exists(select 1 from %I.%I where %I=$1)',r.schema_name,r.table_name,r.column_name) into v_has using old.id;
  if v_has then raise exception '案件仍有關聯歷史資料，請改用結案封存'; end if;
 end loop;
 return old;
end; $$;
revoke all on function public.assert_empty_site_before_delete() from public,anon,authenticated;
drop trigger if exists trg_protect_site_delete_history on public.sites;
create trigger trg_protect_site_delete_history before delete on public.sites for each row execute function public.assert_empty_site_before_delete();

-- Read-only impact inspection; security definer sees all linked rows, not just RLS-visible ones.
create or replace function public.get_site_history_counts(p_site uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; n bigint; result jsonb:='{}';
begin
 if auth.uid() is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '無權檢查案件刪除'; end if;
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
