begin;
insert into public.organizations(id,name) values('a2600000-0000-4000-8000-000000000001','CI disabled');
insert into public.profiles(id,organization_id,name,role,access_template,account_status) values
('b2600000-0000-4000-8000-000000000001','a2600000-0000-4000-8000-000000000001','CI owner','boss','owner','active'),
('b2600000-0000-4000-8000-000000000002','a2600000-0000-4000-8000-000000000001','CI delegate','employee','owner','disabled'),
('b2600000-0000-4000-8000-000000000003','a2600000-0000-4000-8000-000000000001','CI staff','employee','member','disabled');
insert into public.sites(id,organization_id,name) values('c2600000-0000-4000-8000-000000000001','a2600000-0000-4000-8000-000000000001','CI site');
set local role authenticated;
select set_config('request.jwt.claim.sub','b2600000-0000-4000-8000-000000000002',true);
do $$ begin
 if public.current_user_org_id() is not null or public.current_user_role() is not null or public.current_user_is_boss_like() or public.current_user_feature_enabled('photos') then raise exception 'disabled delegate retains access'; end if;
 if exists(select 1 from public.sites where id='c2600000-0000-4000-8000-000000000001') then raise exception 'disabled delegate can read site'; end if;
 begin perform public.boss_set_member_access('b2600000-0000-4000-8000-000000000003','管理員','owner',true); raise exception 'disabled owner grant accepted'; exception when raise_exception then if sqlerrm not like '%僅老闆可設定權限%' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b2600000-0000-4000-8000-000000000003',true);
do $$ begin
 if public.current_user_org_id() is not null or public.current_user_role() is not null or public.current_user_feature_enabled('photos') then raise exception 'disabled staff retains access'; end if;
 begin perform public.create_assigned_todo_atomic(auth.uid(),'CI denied'); raise exception 'disabled staff todo accepted'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b2600000-0000-4000-8000-000000000001',true);
update public.profiles set account_status='active' where id='b2600000-0000-4000-8000-000000000002';
select set_config('request.jwt.claim.sub','b2600000-0000-4000-8000-000000000002',true);
do $$ begin
 if not public.current_user_is_boss_like() or public.current_user_role() is distinct from 'boss' or public.current_user_org_id() is null then raise exception 'reactivation failed'; end if;
 if not exists(select 1 from public.sites where id='c2600000-0000-4000-8000-000000000001') then raise exception 'reactivated delegate site denied'; end if;
end $$;
reset role;
rollback;
