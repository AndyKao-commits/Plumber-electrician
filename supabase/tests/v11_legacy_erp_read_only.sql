-- Isolated PostgreSQL only. Real Data API HTTP testing remains an acceptance gate.
begin;
insert into public.organizations(id,name) values
('a2850000-0000-4000-8000-000000000001','CI ERP A'),
('a2850000-0000-4000-8000-000000000002','CI ERP B');
insert into public.profiles(id,organization_id,name,role,access_template,account_status) values
('b2850000-0000-4000-8000-000000000001','a2850000-0000-4000-8000-000000000001','CI owner','boss','owner','active'),
('b2850000-0000-4000-8000-000000000002','a2850000-0000-4000-8000-000000000001','CI supervisor','employee','admin','active'),
('b2850000-0000-4000-8000-000000000003','a2850000-0000-4000-8000-000000000001','CI worker','employee','member','active'),
('b2850000-0000-4000-8000-000000000004','a2850000-0000-4000-8000-000000000001','CI disabled','employee','owner','disabled'),
('b2850000-0000-4000-8000-000000000005','a2850000-0000-4000-8000-000000000002','CI outsider','boss','owner','active'),
('b2850000-0000-4000-8000-000000000006','a2850000-0000-4000-8000-000000000001','CI delegate','employee','owner','active');
insert into public.materials(id,organization_id,name,unit) values
('c2850000-0000-4000-8000-000000000001','a2850000-0000-4000-8000-000000000001','CI historical material','個');
insert into public.petty_cash_accounts(id,organization_id,custodian_user_id,label) values
('d2850000-0000-4000-8000-000000000001','a2850000-0000-4000-8000-000000000001','b2850000-0000-4000-8000-000000000001','CI historical petty cash');
do $test$ declare t text; r text; p text;
begin
 foreach t in array array['purchases','emergency_limit_events','materials','petty_cash_accounts','petty_cash_top_up_requests','petty_cash_disbursements','petty_cash_ledger_entries'] loop
  foreach r in array array['anon','authenticated'] loop
   foreach p in array array['INSERT','UPDATE','DELETE','TRUNCATE'] loop
    if has_table_privilege(r,format('public.%I',t),p) then raise exception 'Unexpected legacy privilege % % %',r,t,p; end if;
   end loop;
  end loop;
 end loop;
end $test$;
set local role authenticated;
do $test$ declare i int; visible boolean; t text;
begin
 for i in 1..6 loop
  perform set_config('request.jwt.claim.sub','b2850000-0000-4000-8000-00000000000'||i,true);
  visible := i in (1,2,3,6);
  if exists(select 1 from public.materials where id='c2850000-0000-4000-8000-000000000001') <> visible then raise exception 'material read boundary failed for actor %',i; end if;
  if exists(select 1 from public.petty_cash_accounts where id='d2850000-0000-4000-8000-000000000001') <> visible then raise exception 'petty cash read boundary failed for actor %',i; end if;
  foreach t in array array['purchases','emergency_limit_events','materials','petty_cash_accounts','petty_cash_top_up_requests','petty_cash_disbursements','petty_cash_ledger_entries'] loop
   begin execute format('insert into public.%I default values',t); raise exception 'legacy insert accepted: %',t; exception when insufficient_privilege then null; end;
   begin execute format('update public.%I set organization_id=organization_id where false',t); raise exception 'legacy update accepted: %',t; exception when insufficient_privilege then null; end;
   begin execute format('delete from public.%I where false',t); raise exception 'legacy delete accepted: %',t; exception when insufficient_privilege then null; end;
  end loop;
 end loop;
end $test$;
reset role;
set local role anon;
do $test$ begin
 begin
  if exists(select 1 from public.materials where id='c2850000-0000-4000-8000-000000000001') then raise exception 'anon read accepted'; end if;
 exception when insufficient_privilege then null; end;
 begin insert into public.materials default values; raise exception 'anon insert accepted'; exception when insufficient_privilege then null; end;
end $test$;
reset role;
do $test$ begin
 if not exists(select 1 from public.materials where id='c2850000-0000-4000-8000-000000000001' and name='CI historical material') or not exists(select 1 from public.petty_cash_accounts where id='d2850000-0000-4000-8000-000000000001') then raise exception 'historical fixture altered'; end if;
end $test$;
rollback;
