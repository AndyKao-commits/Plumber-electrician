begin;
insert into public.organizations(id,name) values('a2700000-0000-4000-8000-000000000001','CI existing tenant');
insert into auth.users(id,email) values
('b2700000-0000-4000-8000-000000000001','ci-owner-270@example.invalid'),
('b2700000-0000-4000-8000-000000000002','ci-new-270@example.invalid'),
('b2700000-0000-4000-8000-000000000003','ci-disabled-270@example.invalid');
insert into public.profiles(id,organization_id,name,role,access_template,account_status)
values('b2700000-0000-4000-8000-000000000001','a2700000-0000-4000-8000-000000000001','CI owner','boss','owner','active'),
('b2700000-0000-4000-8000-000000000003','a2700000-0000-4000-8000-000000000001','CI disabled','employee','member','disabled');
insert into public.sites(id,organization_id,name) values('c2700000-0000-4000-8000-000000000001','a2700000-0000-4000-8000-000000000001','CI existing site');
do $$ begin
 if has_function_privilege('anon','public.complete_signup(text,text,text)','execute') then raise exception 'anonymous signup RPC exposed'; end if;
 if to_regprocedure('public.complete_signup(text,text)') is not null then
  if has_function_privilege('authenticated','public.complete_signup(text,text)','execute') then raise exception 'legacy signup RPC exposed'; end if;
 end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','b2700000-0000-4000-8000-000000000002',true);
do $$ declare v public.profiles; v_again public.profiles; begin
 begin perform public.complete_signup('CI new',null,null); raise exception 'implicit organization join accepted'; exception when insufficient_privilege then null; end;
 begin perform public.complete_signup('CI new','   ',null); raise exception 'blank organization join accepted'; exception when insufficient_privilege then null; end;
 if public.current_user_org_id() is not null or exists(select 1 from public.sites where id='c2700000-0000-4000-8000-000000000001') then raise exception 'unprovisioned account got access'; end if;
 v:=public.complete_signup('CI new','CI existing tenant',null);
 if v.organization_id is null or v.organization_id='a2700000-0000-4000-8000-000000000001' or v.role::text<>'boss' then raise exception 'explicit creation joined existing tenant'; end if;
 v_again:=public.complete_signup('CI new','CI duplicate',null);
 if v_again.organization_id is distinct from v.organization_id then raise exception 'duplicate signup created another tenant'; end if;
 if exists(select 1 from public.sites where id='c2700000-0000-4000-8000-000000000001') then raise exception 'cross tenant site exposed'; end if;
end $$;
select set_config('request.jwt.claim.sub','b2700000-0000-4000-8000-000000000003',true);
do $$ begin
 begin perform public.complete_signup('CI disabled','CI replacement',null); raise exception 'disabled signup bypass'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
 if (select count(*) from public.profiles where organization_id='a2700000-0000-4000-8000-000000000001')<>2 then raise exception 'existing tenant membership changed'; end if;
end $$;
rollback;
