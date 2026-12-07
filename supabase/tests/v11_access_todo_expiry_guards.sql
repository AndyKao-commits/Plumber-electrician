begin;
insert into public.organizations(id,name) values('a2400000-0000-4000-8000-000000000001','CI access'),('a2400000-0000-4000-8000-000000000002','CI outside');
insert into public.profiles(id,organization_id,name,role,access_template) values
('b2400000-0000-4000-8000-000000000001','a2400000-0000-4000-8000-000000000001','CI owner','boss','owner'),
('b2400000-0000-4000-8000-000000000002','a2400000-0000-4000-8000-000000000001','CI staff','employee','member'),
('b2400000-0000-4000-8000-000000000003','a2400000-0000-4000-8000-000000000002','CI other','employee','member');
insert into public.org_role_groups(id,organization_id,name,template) values('c2400000-0000-4000-8000-000000000001','a2400000-0000-4000-8000-000000000002','CI other group','member');
set local role authenticated;
select set_config('request.jwt.claim.sub','b2400000-0000-4000-8000-000000000002',true);
do $$ begin
 begin update public.profiles set account_status='disabled' where id=auth.uid(); raise exception 'self status change accepted'; exception when insufficient_privilege then null; end;
 if public.create_assigned_todo_atomic('b2400000-0000-4000-8000-000000000001','CI todo') is null then raise exception 'todo not created'; end if;
 begin perform public.create_assigned_todo_atomic('b2400000-0000-4000-8000-000000000003','CI cross org'); raise exception 'cross-org todo accepted'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b2400000-0000-4000-8000-000000000001',true);
do $$ begin
 begin perform public.boss_set_member_access('b2400000-0000-4000-8000-000000000002','CI group','member',false,'c2400000-0000-4000-8000-000000000001'); raise exception 'cross-org group accepted'; exception when raise_exception then if sqlerrm not like '%身分組不屬於%' then raise; end if; end;
 perform public.boss_set_member_access('b2400000-0000-4000-8000-000000000002','主管','admin',false);
 if not exists(select 1 from public.audit_logs where action='permission.update' and target_id='b2400000-0000-4000-8000-000000000002') then raise exception 'access audit missing'; end if;
 if not exists(select 1 from public.audit_logs a join public.notices n on n.id::text=a.target_id where a.action='todo.assign' and n.title='CI todo') then raise exception 'todo audit missing'; end if;
end $$;
reset role;
create function pg_temp.fail_access_todo_audit() returns trigger language plpgsql as $f$ begin
 if new.organization_id='a2400000-0000-4000-8000-000000000001' and new.action in ('permission.update','todo.assign') then raise exception 'CI late audit failure' using errcode='23514'; end if;
 return new;
end $f$;
create trigger ci_fail_access_todo_audit before insert on public.audit_logs for each row execute function pg_temp.fail_access_todo_audit();
set local role authenticated;
select set_config('request.jwt.claim.sub','b2400000-0000-4000-8000-000000000001',true);
do $$ begin
 begin perform public.boss_set_member_access('b2400000-0000-4000-8000-000000000002','管理員','owner',true); raise exception 'access audit failure ignored'; exception when check_violation then null; end;
 if (select access_template from public.profiles where id='b2400000-0000-4000-8000-000000000002')<>'admin' then raise exception 'access rollback failed'; end if;
 begin perform public.create_assigned_todo_atomic(auth.uid(),'CI failed todo'); raise exception 'todo audit failure ignored'; exception when check_violation then null; end;
 if exists(select 1 from public.notices where title='CI failed todo') then raise exception 'todo rollback failed'; end if;
end $$;
reset role;
insert into public.line_flow_drafts(id,organization_id,profile_id,line_user_id,flow_type,flow_status,current_step,draft_payload,last_activity_at)
values('d2400000-0000-4000-8000-000000000001','a2400000-0000-4000-8000-000000000001','b2400000-0000-4000-8000-000000000002','UCI-expiry','todos','collecting','confirm','{"title":"CI draft"}',now()-interval '25 hours');
do $$ begin if has_function_privilege('authenticated','public.expire_line_draft_atomic(uuid,uuid,uuid,timestamptz)','execute') then raise exception 'expiry RPC exposed'; end if; end $$;
set local role service_role;
do $$ declare t timestamptz; begin
 select last_activity_at into t from public.line_flow_drafts where id='d2400000-0000-4000-8000-000000000001';
 if public.expire_line_draft_atomic('d2400000-0000-4000-8000-000000000001','a2400000-0000-4000-8000-000000000001','b2400000-0000-4000-8000-000000000002',t-interval '1 second') then raise exception 'stale expiry accepted'; end if;
 if not public.expire_line_draft_atomic('d2400000-0000-4000-8000-000000000001','a2400000-0000-4000-8000-000000000001','b2400000-0000-4000-8000-000000000002',t) then raise exception 'expiry failed'; end if;
 if public.expire_line_draft_atomic('d2400000-0000-4000-8000-000000000001','a2400000-0000-4000-8000-000000000001','b2400000-0000-4000-8000-000000000002',t) then raise exception 'expiry replay accepted'; end if;
 if not exists(select 1 from public.line_flow_drafts where id='d2400000-0000-4000-8000-000000000001' and flow_status='expired' and draft_payload='{}') then raise exception 'expired payload remains'; end if;
end $$;
reset role;
rollback;
