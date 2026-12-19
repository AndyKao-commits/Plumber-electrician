begin;
insert into public.organizations(id,name) values
('a2930000-0000-4000-8000-000000000001','CI training A'),
('a2930000-0000-4000-8000-000000000002','CI training B');
insert into public.profiles(id,organization_id,name,role,access_template,account_status) values
('b2930000-0000-4000-8000-000000000001','a2930000-0000-4000-8000-000000000001','CI manager','boss','owner','active'),
('b2930000-0000-4000-8000-000000000002','a2930000-0000-4000-8000-000000000001','CI worker','employee','member','active'),
('b2930000-0000-4000-8000-000000000003','a2930000-0000-4000-8000-000000000002','CI other manager','boss','owner','active');
insert into workspace_private.platform_operators(actor_id) values('b2930000-0000-4000-8000-000000000001');
set local role authenticated;
select set_config('request.jwt.claim.sub','b2930000-0000-4000-8000-000000000001',true);
insert into public.nlp_training_cases
(id,organization_id,redacted_text,expected_intent,expected_status,expected_slots,reference_at,verified,created_by,verified_by)
values ('c2930000-0000-4000-8000-000000000001','a2930000-0000-4000-8000-000000000001',
'今天工地買水管花了八百塊','expense.create','needs_clarification','{"amount":800,"time":"15:30"}',
'2026-12-09T17:30:00Z',true,'b2930000-0000-4000-8000-000000000001','b2930000-0000-4000-8000-000000000001');
insert into public.nlp_unknown_phrases (id,organization_id,redacted_text)
values ('d2930000-0000-4000-8000-000000000001','a2930000-0000-4000-8000-000000000001','修剪後待分類句');
update public.nlp_unknown_phrases
set status='classified',classified_intent='todo.create',
reviewed_by='b2930000-0000-4000-8000-000000000001',reviewed_at=now()
where id='d2930000-0000-4000-8000-000000000001';
do $$ begin
 if (select count(*) from public.nlp_training_cases)<>1 then raise exception 'manager training insert failed'; end if;
 if (select count(*) from public.nlp_unknown_phrases where status='classified')<>1 then raise exception 'manager unknown classification failed'; end if;
 begin
  insert into public.nlp_training_cases (organization_id,redacted_text,expected_intent,expected_status,expected_slots,created_by)
  values ('a2930000-0000-4000-8000-000000000001','Bad slots','todo.create','recognized','{"secret":"x"}','b2930000-0000-4000-8000-000000000001');
  raise exception 'unapproved slots accepted';
 exception when check_violation then null;
 end;
end $$;
select set_config('request.jwt.claim.sub','b2930000-0000-4000-8000-000000000002',true);
do $$ begin
 if exists(select 1 from public.nlp_training_cases) or exists(select 1 from public.nlp_unknown_phrases) then raise exception 'staff read training'; end if;
 begin
  insert into public.nlp_unknown_phrases (organization_id,redacted_text)
  values ('a2930000-0000-4000-8000-000000000001','staff raw message');
  raise exception 'staff unknown insert accepted';
 exception when insufficient_privilege then null;
 end;
end $$;
select set_config('request.jwt.claim.sub','b2930000-0000-4000-8000-000000000003',true);
do $$ begin
 if exists(select 1 from public.nlp_training_cases) then raise exception 'cross tenant training read'; end if;
 begin
  insert into public.nlp_training_cases (organization_id,redacted_text,expected_intent,expected_status,created_by)
  values ('a2930000-0000-4000-8000-000000000001','cross','todo.create','recognized',
    'b2930000-0000-4000-8000-000000000003');
  raise exception 'cross tenant training insert accepted';
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;
rollback;
