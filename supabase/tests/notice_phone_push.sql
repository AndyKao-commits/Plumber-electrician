begin;
insert into public.organizations(id,name) values('a5900000-0000-4000-8000-000000000001','Push isolation');
insert into public.profiles(id,organization_id,name,role,account_status) values
('b5900000-0000-4000-8000-000000000001','a5900000-0000-4000-8000-000000000001','Recipient','employee','active'),
('b5900000-0000-4000-8000-000000000002','a5900000-0000-4000-8000-000000000001','Other member','employee','active');
insert into public.web_push_subscriptions(user_id,organization_id,endpoint,p256dh,auth) values
('b5900000-0000-4000-8000-000000000001','a5900000-0000-4000-8000-000000000001','https://fcm.googleapis.com/fcm/send/recipient',repeat('A',87),repeat('B',22)),
('b5900000-0000-4000-8000-000000000002','a5900000-0000-4000-8000-000000000001','https://fcm.googleapis.com/fcm/send/other',repeat('A',87),repeat('B',22));
insert into public.notices(id,user_id,organization_id,kind,title) values('c5900000-0000-4000-8000-000000000001','b5900000-0000-4000-8000-000000000001','a5900000-0000-4000-8000-000000000001','todo','Test todo');
set local role authenticated;
do $$ begin
 begin perform public.claim_notice_phone_push('c5900000-0000-4000-8000-000000000001'); raise exception 'member can dispatch'; exception when insufficient_privilege then null; end;
 begin perform * from public.web_push_test_limits; raise exception 'member can access limits'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role service_role;
do $$ declare v record; begin
 select * into strict v from public.claim_notice_phone_push('c5900000-0000-4000-8000-000000000001');
 if v.endpoint <> 'https://fcm.googleapis.com/fcm/send/recipient' then raise exception 'wrong recipient'; end if;
 if exists(select 1 from public.claim_notice_phone_push('c5900000-0000-4000-8000-000000000001')) then raise exception 'duplicate delivery'; end if;
end $$;
reset role;
rollback;
