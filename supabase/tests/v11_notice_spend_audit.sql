begin;
insert into public.organizations(id,name) values('a2500000-0000-4000-8000-000000000001','CI notices'),('a2500000-0000-4000-8000-000000000002','CI outside');
insert into public.profiles(id,organization_id,name,role,access_template,line_user_id) values
('b2500000-0000-4000-8000-000000000001','a2500000-0000-4000-8000-000000000001','CI owner','boss','owner','UCI-notice-owner'),
('b2500000-0000-4000-8000-000000000002','a2500000-0000-4000-8000-000000000001','CI staff','employee','member','UCI-notice-staff'),
('b2500000-0000-4000-8000-000000000003','a2500000-0000-4000-8000-000000000002','CI other','employee','member','UCI-notice-other');
insert into public.notices(id,organization_id,user_id,kind,title) values
('d2500000-0000-4000-8000-000000000001','a2500000-0000-4000-8000-000000000001','b2500000-0000-4000-8000-000000000002','todo','CI web'),
('d2500000-0000-4000-8000-000000000002','a2500000-0000-4000-8000-000000000001','b2500000-0000-4000-8000-000000000002','todo','CI LINE');
set local role authenticated;
select set_config('request.jwt.claim.sub','b2500000-0000-4000-8000-000000000001',true);
insert into public.org_spend_settings(organization_id,report_review_threshold_ntd,updated_by) values(public.current_user_org_id(),500,auth.uid()) on conflict(organization_id) do update set report_review_threshold_ntd=excluded.report_review_threshold_ntd,updated_by=excluded.updated_by;
select set_config('request.jwt.claim.sub','b2500000-0000-4000-8000-000000000002',true);
update public.notices set status='done',unread=false where id='d2500000-0000-4000-8000-000000000001';
update public.notices set status='done',unread=false where id='d2500000-0000-4000-8000-000000000001';
reset role;
set local role service_role;
do $$ begin
 begin perform public.complete_line_todo_atomic('d2500000-0000-4000-8000-000000000002','a2500000-0000-4000-8000-000000000002','b2500000-0000-4000-8000-000000000003','UCI-notice-other'); raise exception 'cross org todo accepted'; exception when insufficient_privilege then null; end;
 perform public.complete_line_todo_atomic('d2500000-0000-4000-8000-000000000002','a2500000-0000-4000-8000-000000000001','b2500000-0000-4000-8000-000000000002','UCI-notice-staff');
 perform public.complete_line_todo_atomic('d2500000-0000-4000-8000-000000000002','a2500000-0000-4000-8000-000000000001','b2500000-0000-4000-8000-000000000002','UCI-notice-staff');
end $$;
reset role;
do $$ begin
 if (select count(*) from public.audit_logs where organization_id='a2500000-0000-4000-8000-000000000001' and action='todo.complete')<>2 then raise exception 'todo audit missing or duplicate'; end if;
 if not exists(select 1 from public.audit_logs where organization_id='a2500000-0000-4000-8000-000000000001' and target_type='org_spend_settings') then raise exception 'spend audit missing'; end if;
 if has_function_privilege('authenticated','public.complete_line_todo_atomic(uuid,uuid,uuid,text)','execute') then raise exception 'LINE todo RPC exposed'; end if;
end $$;
create function pg_temp.fail_spend_audit() returns trigger language plpgsql as $f$ begin
 if new.target_type='org_spend_settings' and new.organization_id='a2500000-0000-4000-8000-000000000001' then raise exception 'CI late audit failure' using errcode='23514'; end if;
 return new;
end $f$;
create trigger ci_fail_spend_audit before insert on public.audit_logs for each row execute function pg_temp.fail_spend_audit();
set local role authenticated;
select set_config('request.jwt.claim.sub','b2500000-0000-4000-8000-000000000001',true);
do $$ begin
 begin update public.org_spend_settings set report_review_threshold_ntd=800 where organization_id=public.current_user_org_id(); raise exception 'late audit failure ignored'; exception when check_violation then null; end;
 if (select report_review_threshold_ntd from public.org_spend_settings where organization_id=public.current_user_org_id())<>500 then raise exception 'spend rollback failed'; end if;
end $$;
reset role;
rollback;
