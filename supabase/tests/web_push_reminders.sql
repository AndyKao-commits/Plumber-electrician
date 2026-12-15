begin;
-- A transaction-local clock replacement tests boundaries without waiting for a real scheduled time.
do $$ begin
 execute replace(pg_get_functiondef('public.claim_web_push_reminders()'::regprocedure),
   'clock_timestamp()', '(current_setting(''test.web_push_now'')::timestamptz)');
end $$;
insert into public.organizations(id,name) values
 ('a4900000-0000-4000-8000-000000000001','Push test A'),
 ('a4900000-0000-4000-8000-000000000002','Push test B');
insert into public.profiles(id,organization_id,name,role,account_status) values
 ('b4900000-0000-4000-8000-000000000001','a4900000-0000-4000-8000-000000000001','Push A','employee','active'),
 ('b4900000-0000-4000-8000-000000000002','a4900000-0000-4000-8000-000000000002','Push B','boss','active'),
 ('b4900000-0000-4000-8000-000000000003','a4900000-0000-4000-8000-000000000001','Disabled','employee','disabled');
set local role authenticated;
select set_config('request.jwt.claim.sub','b4900000-0000-4000-8000-000000000001',true);
insert into public.web_push_subscriptions(endpoint,p256dh,auth)
 values('https://fcm.googleapis.com/fcm/send/test-a',repeat('A',87),repeat('B',22));
do $$ begin
 if (select count(*) from public.web_push_subscriptions) <> 1 then raise exception 'own subscription missing'; end if;
 begin perform public.claim_web_push_reminders(); raise exception 'staff can dispatch'; exception when insufficient_privilege then null; end;
 begin insert into public.web_push_subscriptions(endpoint,p256dh,auth) values('https://127.0.0.1/push',repeat('A',87),repeat('B',22)); raise exception 'SSRF accepted'; exception when check_violation then null; end;
 begin update public.web_push_subscriptions set user_id='b4900000-0000-4000-8000-000000000002'; raise exception 'owner transfer accepted'; exception when insufficient_privilege then null; end;
 begin perform * from public.web_push_deliveries; raise exception 'staff can read delivery ledger'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b4900000-0000-4000-8000-000000000002',true);
do $$ begin
 if exists(select 1 from public.web_push_subscriptions) then raise exception 'cross-tenant subscription leak'; end if;
 delete from public.web_push_subscriptions;
end $$;
select set_config('request.jwt.claim.sub','b4900000-0000-4000-8000-000000000003',true);
do $$ begin
 begin insert into public.web_push_subscriptions(endpoint,p256dh,auth) values('https://fcm.googleapis.com/fcm/send/disabled',repeat('A',87),repeat('B',22)); raise exception 'disabled subscription accepted'; exception when insufficient_privilege or not_null_violation then null; end;
end $$;
reset role;
-- A previously enabled subscription belonging to a now-disabled user must not be sent.
insert into public.web_push_subscriptions(user_id,organization_id,endpoint,p256dh,auth) values
 ('b4900000-0000-4000-8000-000000000003','a4900000-0000-4000-8000-000000000001','https://fcm.googleapis.com/fcm/send/disabled-existing',repeat('A',87),repeat('B',22));
set local role service_role;
select set_config('test.web_push_now','2026-12-13T23:29:59Z',true);
do $$ begin if exists(select 1 from public.claim_web_push_reminders()) then raise exception 'early dispatch'; end if; end $$;
select set_config('test.web_push_now','2026-12-13T23:30:00Z',true);
do $$ declare v record; begin
 select * into strict v from public.claim_web_push_reminders();
 if v.slot <> 'morning' or v.local_date <> date '2026-12-14' then raise exception 'wrong Taipei schedule'; end if;
 if exists(select 1 from public.claim_web_push_reminders()) then raise exception 'duplicate dispatch'; end if;
end $$;
select set_config('test.web_push_now','2026-12-14T04:00:00Z',true);
do $$ begin if (select count(*) from public.claim_web_push_reminders()) <> 1 then raise exception 'noon missing'; end if; end $$;
select set_config('test.web_push_now','2026-12-14T09:00:00Z',true);
do $$ begin if (select count(*) from public.claim_web_push_reminders()) <> 1 then raise exception 'evening missing'; end if; end $$;
select set_config('test.web_push_now','2026-12-14T23:30:00Z',true);
do $$ declare v record; prev integer; begin
 select message_index into strict prev from public.web_push_deliveries where slot='morning' and local_date='2026-12-14';
 select * into strict v from public.claim_web_push_reminders();
 if v.message_index=prev then raise exception 'consecutive repeated message'; end if;
end $$;
select set_config('test.web_push_now','2026-12-18T23:30:00Z',true);
do $$ begin if exists(select 1 from public.claim_web_push_reminders()) then raise exception 'Saturday dispatch'; end if; end $$;
select set_config('test.web_push_now','2026-12-20T04:00:00Z',true);
do $$ begin if exists(select 1 from public.claim_web_push_reminders()) then raise exception 'Sunday dispatch'; end if; end $$;
select set_config('test.web_push_now','2026-12-21T23:35:00Z',true);
do $$ begin if exists(select 1 from public.claim_web_push_reminders()) then raise exception 'stale dispatch'; end if; end $$;
reset role;
set local role anon;
do $$ begin
 begin perform public.claim_web_push_reminders(); raise exception 'anonymous dispatch'; exception when insufficient_privilege then null; end;
 begin perform * from public.web_push_subscriptions; raise exception 'anonymous subscription read'; exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
