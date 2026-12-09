begin;
insert into public.organizations(id,name) values ('a2910000-0000-4000-8000-000000000001','CI announcements'),('a2910000-0000-4000-8000-000000000002','CI other announcements');
insert into public.profiles(id,organization_id,name,role,access_template,account_status) values
('b2910000-0000-4000-8000-000000000001','a2910000-0000-4000-8000-000000000001','CI owner','boss','owner','active'),
('b2910000-0000-4000-8000-000000000002','a2910000-0000-4000-8000-000000000001','CI worker','employee','member','active'),
('b2910000-0000-4000-8000-000000000003','a2910000-0000-4000-8000-000000000002','CI outsider','boss','owner','active'),
('b2910000-0000-4000-8000-000000000004','a2910000-0000-4000-8000-000000000001','CI supervisor','employee','admin','active'),
('b2910000-0000-4000-8000-000000000005','a2910000-0000-4000-8000-000000000001','CI disabled','employee','owner','disabled');
set local role authenticated;
select set_config('request.jwt.claim.sub','b2910000-0000-4000-8000-000000000001',true);
select public.publish_org_announcement(' First ',' Message ','c2910000-0000-4000-8000-000000000001');
select public.publish_org_announcement(' First ',' Message ','c2910000-0000-4000-8000-000000000001');
do $$ begin
 if (select count(*) from public.org_announcements)<>1 then raise exception 'publish retry duplicated'; end if;
end $$;
select set_config('request.jwt.claim.sub','b2910000-0000-4000-8000-000000000002',true);
do $$ begin
 if (select count(*) from public.org_announcements)<>1 then raise exception 'staff cannot read'; end if;
 begin perform public.publish_org_announcement('Denied','Denied','c2910000-0000-4000-8000-000000000003'); raise exception 'staff publish accepted'; exception when insufficient_privilege then null; end;
 begin perform public.withdraw_org_announcement('c2910000-0000-4000-8000-000000000001'); raise exception 'staff withdraw accepted'; exception when insufficient_privilege then null; end;
 begin update public.org_announcements set body='forged'; raise exception 'direct update accepted'; exception when insufficient_privilege then null; end;
end $$;
select public.dismiss_org_announcement('c2910000-0000-4000-8000-000000000001');
select public.dismiss_org_announcement('c2910000-0000-4000-8000-000000000001');
do $$ begin if (select count(*) from public.org_announcement_dismissals)<>1 then raise exception 'dismissal not idempotent'; end if; end $$;
select set_config('request.jwt.claim.sub','b2910000-0000-4000-8000-000000000004',true);
do $$ begin
 if (select count(*) from public.org_announcements)<>1 or exists(select 1 from public.org_announcement_dismissals) then raise exception 'supervisor visibility wrong'; end if;
 begin perform public.publish_org_announcement('Denied','Denied','c2910000-0000-4000-8000-000000000003'); raise exception 'supervisor publish accepted'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b2910000-0000-4000-8000-000000000003',true);
do $$ begin
 if exists(select 1 from public.org_announcements) or exists(select 1 from public.org_announcement_dismissals) then raise exception 'cross tenant read'; end if;
 begin perform public.dismiss_org_announcement('c2910000-0000-4000-8000-000000000001'); raise exception 'cross tenant dismissal accepted'; exception when raise_exception then if sqlerrm not like '%公告已更新或不存在%' then raise; end if; end;
 begin perform public.withdraw_org_announcement('c2910000-0000-4000-8000-000000000001'); raise exception 'cross tenant withdraw accepted'; exception when raise_exception then if sqlerrm not like '%公告已撤下或不存在%' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b2910000-0000-4000-8000-000000000005',true);
do $$ begin
 if exists(select 1 from public.org_announcements) then raise exception 'disabled account read'; end if;
 begin perform public.publish_org_announcement('Denied','Denied','c2910000-0000-4000-8000-000000000003'); raise exception 'disabled publish accepted'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b2910000-0000-4000-8000-000000000001',true);
select public.publish_org_announcement('Second','New content','c2910000-0000-4000-8000-000000000002');
select set_config('request.jwt.claim.sub','b2910000-0000-4000-8000-000000000002',true);
do $$ begin
 if (select count(*) from public.org_announcements)<>1 or not exists(select 1 from public.org_announcements where id='c2910000-0000-4000-8000-000000000002') then raise exception 'new announcement missing'; end if;
 if exists(select 1 from public.org_announcement_dismissals where announcement_id='c2910000-0000-4000-8000-000000000002') then raise exception 'old dismissal hid new announcement'; end if;
end $$;
select set_config('request.jwt.claim.sub','b2910000-0000-4000-8000-000000000001',true);
select public.withdraw_org_announcement('c2910000-0000-4000-8000-000000000002');
select set_config('request.jwt.claim.sub','b2910000-0000-4000-8000-000000000002',true);
do $$ begin if exists(select 1 from public.org_announcements) then raise exception 'withdrawn announcement visible'; end if; end $$;
reset role;
set local role anon;
do $$ begin
 begin perform public.publish_org_announcement('Denied','Denied','c2910000-0000-4000-8000-000000000003'); raise exception 'anonymous publish accepted'; exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
