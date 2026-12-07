-- Run against disposable database after migrations.
begin;
do $$
declare p record; f text;
begin
select qual,with_check into strict p from pg_policies where schemaname='public' and tablename='case_operating_costs' and policyname='case_operating_costs_finance_all';
if p.qual not like '%current_user_is_boss_like%' or p.with_check not like '%current_user_is_boss_like%' then raise exception 'manager guard missing'; end if;
if p.qual like '%finance_authorized%' or p.with_check like '%finance_authorized%' then raise exception 'legacy grant remains'; end if;
if p.qual not like '%current_user_org_id%' or p.with_check not like '%current_user_org_id%' then raise exception 'organization guard missing'; end if;
select pg_get_functiondef('public.boss_set_member_access(uuid,text,text,boolean,uuid,jsonb,jsonb)'::regprocedure) into f;
if f not like '%finance_authorized = (p_access_template = ''owner'')%' then raise exception 'independent grant remains'; end if;
if f not like '%organization_id is distinct from v_actor_org%' then raise exception 'cross-org guard missing'; end if;
select pg_get_functiondef('public.admin_purge_member_profile(uuid,text)'::regprocedure) into f;
if f not like '%current_user_is_boss_like()%' or f not like '%organization_id is distinct from v_actor.organization_id%' then raise exception 'account manager/org guard missing'; end if;
if has_function_privilege('anon','public.boss_set_member_access(uuid,text,text,boolean,uuid,jsonb,jsonb)','execute') or has_function_privilege('anon','public.admin_purge_member_profile(uuid,text)','execute') then raise exception 'anonymous RPC access'; end if;
end $$;
rollback;
