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

-- Synthetic accounts and organizations. All writes rolled back.
insert into public.organizations(id,name) values
('a1100000-0000-4000-8000-000000000001','V11 CI A'),
('a1100000-0000-4000-8000-000000000002','V11 CI B');
insert into public.profiles(id,organization_id,name,role,access_template,finance_authorized) values
('b1100000-0000-4000-8000-000000000001','a1100000-0000-4000-8000-000000000001','CI owner','boss','owner',true),
('b1100000-0000-4000-8000-000000000002','a1100000-0000-4000-8000-000000000001','CI manager','employee','owner',false),
('b1100000-0000-4000-8000-000000000003','a1100000-0000-4000-8000-000000000001','CI supervisor','employee','admin',true),
('b1100000-0000-4000-8000-000000000004','a1100000-0000-4000-8000-000000000001','CI worker','employee','member',true),
('b1100000-0000-4000-8000-000000000005','a1100000-0000-4000-8000-000000000002','CI outsider','employee','member',false);
set local role authenticated;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
do $$ begin
 if not public.current_user_is_boss_like() or public.current_user_role() <> 'boss' then raise exception 'owner authority regression'; end if;
 perform public.boss_set_member_access('b1100000-0000-4000-8000-000000000004','師傅','member',true);
 if exists(select 1 from public.profiles where id='b1100000-0000-4000-8000-000000000004' and finance_authorized) then raise exception 'legacy finance flag accepted'; end if;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000002',true);
do $$ begin
 if not public.current_user_is_boss_like() or public.current_user_role() <> 'boss' then raise exception 'delegated owner authority regression'; end if;
 perform public.boss_set_member_access('b1100000-0000-4000-8000-000000000004','師傅','member',false);
 begin
  perform public.boss_set_member_access('b1100000-0000-4000-8000-000000000005','管理員','owner',true);
  raise exception 'unexpected cross-org grant';
 exception when raise_exception then
  if sqlerrm not like '%不得跨組織設定%' then raise; end if;
 end;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000003',true);
do $$ begin
 if public.current_user_is_boss_like() or public.current_user_role() <> 'admin' then raise exception 'supervisor escalated'; end if;
 begin
  perform public.boss_set_member_access('b1100000-0000-4000-8000-000000000004','管理員','owner',true);
  raise exception 'unexpected supervisor grant';
 exception when raise_exception then
  if sqlerrm not like '%僅老闆可設定權限%' then raise; end if;
 end;
 begin
  perform public.admin_purge_member_profile('b1100000-0000-4000-8000-000000000004','CI worker');
  raise exception 'unexpected supervisor purge';
 exception when raise_exception then
  if sqlerrm not like '%無權使用帳號管理%' then raise; end if;
 end;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
do $$ begin
 if public.current_user_is_boss_like() or public.current_user_role() <> 'member' then raise exception 'worker escalated'; end if;
 begin
  perform public.boss_set_member_access('b1100000-0000-4000-8000-000000000004','管理員','owner',true);
  raise exception 'unexpected worker grant';
 exception when raise_exception then
  if sqlerrm not like '%僅老闆可設定權限%' then raise; end if;
 end;
end $$;
rollback;
