-- Re-evaluate active account status at the central tenant/role boundaries,
-- including existing sessions. Do not remove any profile or historical data.
create or replace function public.current_user_org_id()
returns uuid language sql stable security definer set search_path=public,pg_temp as $org$
 select organization_id from public.profiles where id=auth.uid() and coalesce(account_status,'active')='active'
$org$;
create or replace function public.current_user_role()
returns text language sql stable security definer set search_path=public,pg_temp as $role$
 select case when role::text in ('boss','owner') or access_template='owner' then 'boss'
 when access_template='admin' then 'admin' when access_template='member' then 'member' else role::text end
 from public.profiles where id=auth.uid() and coalesce(account_status,'active')='active'
$role$;
create or replace function public.current_user_is_boss_like()
returns boolean language sql stable security definer set search_path=public,pg_temp as $boss$
 select exists(select 1 from public.profiles where id=auth.uid() and coalesce(account_status,'active')='active' and (role::text in ('boss','owner') or access_template='owner'))
$boss$;
revoke all on function public.current_user_org_id(),public.current_user_role(),public.current_user_is_boss_like() from public,anon;
grant execute on function public.current_user_org_id(),public.current_user_role(),public.current_user_is_boss_like() to authenticated;

-- Preserve feature defaults and override precedence; disabled accounts have none.
create or replace function public.current_user_feature_enabled(p_feature text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $feature$
 select coalesce((select case
 when p_feature not in ('quotes','site_delete','photos') then false
 when p.role::text in ('boss','owner') or p.access_template='owner' then true
 when jsonb_typeof(p.permission_overrides->p_feature)='boolean' then (p.permission_overrides->>p_feature)::boolean
 when jsonb_typeof(p.features->p_feature)='boolean' then (p.features->>p_feature)::boolean
 when p_feature='quotes' then coalesce(p.access_template='admin',false)
 when p_feature='photos' then true else false end
 from public.profiles p where p.id=auth.uid() and coalesce(p.account_status,'active')='active'),false)
$feature$;
revoke all on function public.current_user_feature_enabled(text) from public,anon;
grant execute on function public.current_user_feature_enabled(text) to authenticated;
notify pgrst,'reload schema';
