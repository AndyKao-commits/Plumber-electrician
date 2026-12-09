-- Isolated fixtures only; full rollback at end.
begin;
insert into public.organizations(id,name) values('a1600000-0000-4000-8000-000000000001','CI assignment A'),('a1600000-0000-4000-8000-000000000002','CI assignment B');
insert into public.profiles(id,organization_id,name,role,access_template) values
('b1600000-0000-4000-8000-000000000001','a1600000-0000-4000-8000-000000000001','CI boss','boss','owner'),
('b1600000-0000-4000-8000-000000000002','a1600000-0000-4000-8000-000000000001','CI delegate','employee','owner'),
('b1600000-0000-4000-8000-000000000003','a1600000-0000-4000-8000-000000000001','CI supervisor','employee','admin'),
('b1600000-0000-4000-8000-000000000004','a1600000-0000-4000-8000-000000000001','CI worker','employee','member'),
('b1600000-0000-4000-8000-000000000005','a1600000-0000-4000-8000-000000000002','CI outsider','employee','member');
insert into public.sites(id,organization_id,name) values
('c1600000-0000-4000-8000-000000000001','a1600000-0000-4000-8000-000000000001','CI site A'),
('c1600000-0000-4000-8000-000000000002','a1600000-0000-4000-8000-000000000001','CI site B'),
('c1600000-0000-4000-8000-000000000003','a1600000-0000-4000-8000-000000000002','CI outside');
do $$ begin
 if has_function_privilege('anon','public.set_site_members_atomic(uuid,uuid[])','execute') or has_function_privilege('anon','public.assign_attendance_site_atomic(uuid)','execute') or has_function_privilege('authenticated','public.assign_attendance_site_line_atomic(uuid,uuid,uuid,uuid)','execute') then raise exception 'RPC grant leak'; end if;
 if has_table_privilege('authenticated','public.site_members','insert') or has_table_privilege('authenticated','public.site_members','delete') then raise exception 'direct membership mutation granted'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000001',true);
select public.set_site_members_atomic('c1600000-0000-4000-8000-000000000001',array['b1600000-0000-4000-8000-000000000004'::uuid]);
select set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000002',true);
do $$ begin
 perform public.set_site_members_atomic('c1600000-0000-4000-8000-000000000002',array['b1600000-0000-4000-8000-000000000004'::uuid]);
 begin perform public.set_site_members_atomic('c1600000-0000-4000-8000-000000000001',array['b1600000-0000-4000-8000-000000000005'::uuid]); raise exception 'cross org member accepted'; exception when insufficient_privilege then null; end;
 begin perform public.set_site_members_atomic('c1600000-0000-4000-8000-000000000003',array[]::uuid[]); raise exception 'cross org site accepted'; exception when insufficient_privilege then null; end;
 if not exists(select 1 from public.site_members where site_id='c1600000-0000-4000-8000-000000000001' and user_id='b1600000-0000-4000-8000-000000000004') then raise exception 'membership lost'; end if;
end $$;
select set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000003',true);
do $$ begin
 begin perform public.set_site_members_atomic('c1600000-0000-4000-8000-000000000001',array[]::uuid[]); raise exception 'supervisor replaced membership'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000004',true);
do $$ begin
 begin perform public.set_site_members_atomic('c1600000-0000-4000-8000-000000000001',array[]::uuid[]); raise exception 'worker replaced membership'; exception when insufficient_privilege then null; end;
end $$;
insert into public.attendance(id,organization_id,user_id,clock_in_at,status,job_type) values('d1600000-0000-4000-8000-000000000001',public.current_user_org_id(),auth.uid(),now(),'clocked_in','project');
select public.assign_attendance_site_atomic('c1600000-0000-4000-8000-000000000001');
do $$ begin
 if (select count(*) from public.location_checkins where attendance_id='d1600000-0000-4000-8000-000000000001')<>1 then raise exception 'visit missing'; end if;
 begin perform public.assign_attendance_site_atomic('c1600000-0000-4000-8000-000000000003'); raise exception 'cross org assign accepted'; exception when insufficient_privilege then null; end;
 begin update public.attendance set site_id='c1600000-0000-4000-8000-000000000002' where id='d1600000-0000-4000-8000-000000000001'; raise exception 'raw assignment accepted'; exception when insufficient_privilege then null; end;
end $$;
reset role;
-- Force late failure after the membership deletion or attendance UPDATE.
create function pg_temp.fail_ci_members() returns trigger language plpgsql as $f$ begin
 if new.site_id='c1600000-0000-4000-8000-000000000001' then raise exception 'CI membership late failure' using errcode='23514'; end if;
 return new;
end $f$;
create trigger ci_members_failure before insert on public.site_members for each row execute function pg_temp.fail_ci_members();
create function pg_temp.fail_ci_visit() returns trigger language plpgsql as $f$ begin
 if new.site_id='c1600000-0000-4000-8000-000000000002' then raise exception 'CI visit late failure' using errcode='23514'; end if;
 return new;
end $f$;
create trigger ci_visit_failure before insert on public.location_checkins for each row execute function pg_temp.fail_ci_visit();
set local role authenticated;
select set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000001',true);
do $$ begin
 begin perform public.set_site_members_atomic('c1600000-0000-4000-8000-000000000001',array['b1600000-0000-4000-8000-000000000003'::uuid]); raise exception 'membership late failure not raised'; exception when check_violation then null; end;
 if not exists(select 1 from public.site_members where site_id='c1600000-0000-4000-8000-000000000001' and user_id='b1600000-0000-4000-8000-000000000004') then raise exception 'membership rollback failed'; end if;
 if (select count(*) from public.audit_logs where action='permission.update' and target_id='c1600000-0000-4000-8000-000000000001')<>1 then raise exception 'failed membership audit persisted'; end if;
end $$;
select set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000004',true);
do $$ begin
 begin perform public.assign_attendance_site_atomic('c1600000-0000-4000-8000-000000000002'); raise exception 'visit late failure not raised'; exception when check_violation then null; end;
 if (select site_id from public.attendance where id='d1600000-0000-4000-8000-000000000001') is distinct from 'c1600000-0000-4000-8000-000000000001'::uuid then raise exception 'attendance rollback failed'; end if;
 if (select count(*) from public.location_checkins where attendance_id='d1600000-0000-4000-8000-000000000001')<>1 then raise exception 'failed visit persisted'; end if;
end $$;
reset role;
drop trigger ci_members_failure on public.site_members;
drop trigger ci_visit_failure on public.location_checkins;
set local role service_role;
select set_config('request.jwt.claim.sub','',true);
select public.assign_attendance_site_line_atomic('b1600000-0000-4000-8000-000000000004','a1600000-0000-4000-8000-000000000001','c1600000-0000-4000-8000-000000000002','d1600000-0000-4000-8000-000000000001');
reset role;
do $$ begin
 if (select site_id from public.attendance where id='d1600000-0000-4000-8000-000000000001') is distinct from 'c1600000-0000-4000-8000-000000000002'::uuid then raise exception 'LINE assignment failed'; end if;
 if (select count(*) from public.location_checkins where attendance_id='d1600000-0000-4000-8000-000000000001')<>2 then raise exception 'LINE visit missing'; end if;
end $$;
-- Deleting an individual visit leaves the actual attendance and other visits intact.
set local role authenticated;
select set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000001',true);
do $location_test$
declare v_id uuid; v_preview jsonb;
begin
 select id into strict v_id from public.location_checkins where attendance_id='d1600000-0000-4000-8000-000000000001' and site_id='c1600000-0000-4000-8000-000000000001';
 perform set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000002',true);
 v_preview:=public.get_location_checkin_delete_preview(v_id);
 perform set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000004',true);
 begin perform public.delete_location_checkin_confirmed(v_id,v_preview); raise exception 'worker deleted visit'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000003',true);
 begin perform public.get_location_checkin_delete_preview(v_id); raise exception 'supervisor obtained preview'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000002',true);
 begin
  perform public.delete_location_checkin_confirmed(v_id,v_preview||'{"revision":"stale"}'::jsonb);
  raise exception 'stale location preview accepted';
 exception when raise_exception then if sqlerrm <> '地點紀錄已變更，請重新確認' then raise; end if; end;
 perform public.delete_location_checkin_confirmed(v_id,v_preview);
 begin perform public.delete_location_checkin_confirmed(v_id,v_preview); raise exception 'duplicate location deletion accepted'; exception when insufficient_privilege then null; end;
end $location_test$;
reset role;
do $location_test$
begin
 if (select count(*) from public.location_checkins where attendance_id='d1600000-0000-4000-8000-000000000001')<>1 then raise exception 'unrelated location lost'; end if;
 if not exists(select 1 from public.attendance where id='d1600000-0000-4000-8000-000000000001' and status='clocked_in' and clock_in_at=now() and clock_out_at is null and site_id='c1600000-0000-4000-8000-000000000002') then raise exception 'attendance changed'; end if;
 if (select count(*) from public.audit_logs where action='location_checkin.delete' and organization_id='a1600000-0000-4000-8000-000000000001')<>1 then raise exception 'location deletion audit missing or duplicated'; end if;
end $location_test$;

-- Independent attendance deletion: direct child IDs only, daily salary remains.
select set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000001',true);
insert into public.attendance_corrections(id,organization_id,user_id,attendance_id,proposed_clock_in_at,reason,status)
values('e1600000-0000-4000-8000-000000000001',public.current_user_org_id(),'b1600000-0000-4000-8000-000000000004','d1600000-0000-4000-8000-000000000001',now(),'CI linked correction','pending');
insert into public.salary_entries(id,organization_id,user_id,user_name,period_year,period_month,entry_date,category,amount,title,status,created_by,source,attendance_date,day_fraction)
values('e1600000-0000-4000-8000-000000000002',public.current_user_org_id(),'b1600000-0000-4000-8000-000000000004','CI worker',
 extract(year from now() at time zone 'Asia/Taipei')::int,extract(month from now() at time zone 'Asia/Taipei')::int,
 (now() at time zone 'Asia/Taipei')::date,'base',1000,'CI daily wage','confirmed',auth.uid(),'attendance_daily',(now() at time zone 'Asia/Taipei')::date,1);
set local role authenticated;
do $att_test$
declare aid uuid:='d1600000-0000-4000-8000-000000000001'; p jsonb; result jsonb;
begin
 p:=public.get_attendance_delete_preview(aid);
 if p->>'locationCount' is distinct from '1' or p->>'correctionCount' is distinct from '1' or p->>'dailyWageCount' is distinct from '1' then raise exception 'attendance preview counts wrong: %',p; end if;
 perform set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000004',true);
 begin perform public.delete_attendance_confirmed(aid,p); raise exception 'worker deletion accepted'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000003',true);
 begin perform public.get_attendance_delete_preview(aid); raise exception 'supervisor preview accepted'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000005',true);
 begin perform public.get_attendance_delete_preview(aid); raise exception 'outside preview accepted'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000002',true);
 begin perform public.delete_attendance_confirmed(aid,p||'{"revision":"stale"}'); raise exception 'stale attendance preview accepted'; exception when raise_exception then if sqlerrm not like '%重新確認%' then raise; end if; end;
 result:=public.delete_attendance_confirmed(aid,p);
 if result->>'id' is distinct from aid::text then raise exception 'incorrect deletion result'; end if;
 begin perform public.delete_attendance_confirmed(aid,p); raise exception 'duplicate attendance deletion accepted'; exception when insufficient_privilege then null; end;
end $att_test$;
reset role;
do $$ begin
 if exists(select 1 from public.attendance where id='d1600000-0000-4000-8000-000000000001')
 or exists(select 1 from public.location_checkins where attendance_id='d1600000-0000-4000-8000-000000000001')
 or exists(select 1 from public.attendance_corrections where id='e1600000-0000-4000-8000-000000000001')
 or not exists(select 1 from public.salary_entries where id='e1600000-0000-4000-8000-000000000002' and amount=1000 and status='confirmed')
 or (select count(*) from public.audit_logs where action='attendance.delete' and target_id='d1600000-0000-4000-8000-000000000001')<>1
 then raise exception 'attendance purge scope, salary or audit incorrect'; end if;
end $$;

-- Independent approved correction deletion preserves the actual attendance.
select set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000004',true);
set local role authenticated;
insert into public.attendance_corrections(id,organization_id,user_id,proposed_clock_in_at,proposed_clock_out_at,reason,status)
values('e1600000-0000-4000-8000-000000000003',public.current_user_org_id(),auth.uid(),'2026-11-05T01:00:00Z','2026-11-05T09:00:00Z','CI independent correction','pending');
select set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000001',true);
do $independent$
declare cid uuid:='e1600000-0000-4000-8000-000000000003'; p jsonb; aid uuid; original jsonb;
begin
 perform public.approve_attendance_correction_atomic(cid);
 select id,to_jsonb(a) into strict aid,original from public.attendance a
 where a.user_id='b1600000-0000-4000-8000-000000000004' and a.clock_in_at='2026-11-05T01:00:00Z';
 p:=public.get_attendance_correction_delete_preview(cid);
 if p->>'status' is distinct from 'approved' then raise exception 'approved preview missing'; end if;
 perform set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000004',true);
 begin perform public.delete_attendance_correction_confirmed(cid,p); raise exception 'worker correction deletion accepted'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b1600000-0000-4000-8000-000000000002',true);
 begin perform public.delete_attendance_correction_confirmed(cid,p||'{"revision":"stale"}'); raise exception 'stale correction accepted'; exception when raise_exception then if sqlerrm not like '%重新確認%' then raise; end if; end;
 perform public.delete_attendance_correction_confirmed(cid,p);
 if exists(select 1 from public.attendance_corrections where id=cid)
 or (select to_jsonb(a) from public.attendance a where id=aid) is distinct from original
 then raise exception 'correction deletion altered actual attendance'; end if;
end $independent$;
reset role;
rollback;
