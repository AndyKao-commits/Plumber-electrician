begin;
insert into public.organizations(id,name) values
('a2920000-0000-4000-8000-000000000001','CI NLP A'),
('a2920000-0000-4000-8000-000000000002','CI NLP B');
insert into public.profiles(id,organization_id,name,role,access_template,account_status) values
('b2920000-0000-4000-8000-000000000001','a2920000-0000-4000-8000-000000000001','CI manager','boss','owner','active'),
('b2920000-0000-4000-8000-000000000002','a2920000-0000-4000-8000-000000000001','CI staff','employee','member','active'),
('b2920000-0000-4000-8000-000000000003','a2920000-0000-4000-8000-000000000002','CI other manager','boss','owner','active');
do $$ begin
  if has_table_privilege('authenticated', 'public.nlp_rules', 'TRUNCATE')
    or has_table_privilege('authenticated', 'public.nlp_rule_versions', 'INSERT')
    or has_table_privilege('authenticated', 'public.nlp_rule_versions', 'TRUNCATE')
    or has_table_privilege('authenticated', 'public.nlp_training_cases', 'TRUNCATE')
    or has_table_privilege('authenticated', 'public.nlp_unknown_phrases', 'TRUNCATE')
    or has_table_privilege('anon', 'public.nlp_rules', 'SELECT') then
    raise exception 'NLP table grants exceed approved scope';
  end if;
end $$;
insert into workspace_private.platform_operators(actor_id) values('b2920000-0000-4000-8000-000000000001');
set local role authenticated;
select set_config('request.jwt.claim.sub','b2920000-0000-4000-8000-000000000001',true);
insert into public.nlp_rules (id,organization_id,rule_key,kind,intent_id,payload,created_by,updated_by)
values ('c2920000-0000-4000-8000-000000000001','a2920000-0000-4000-8000-000000000001',
'advance.word','synonym','expense.advance','{"term":"先墊"}',
'b2920000-0000-4000-8000-000000000001','b2920000-0000-4000-8000-000000000001');
update public.nlp_rules set enabled=true where rule_key='advance.word';
do $$ begin
  if (select revision from public.nlp_rules where rule_key='advance.word') <> 2 then raise exception 'NLP revision missing'; end if;
  if (select count(*) from public.nlp_rule_versions where rule_id='c2920000-0000-4000-8000-000000000001') <> 2 then raise exception 'NLP history missing'; end if;
  begin
    update public.nlp_rules set intent_id='unapproved.execute' where rule_key='advance.word';
    raise exception 'unapproved intent accepted';
  exception when check_violation then null;
  end;
end $$;
select set_config('request.jwt.claim.sub','b2920000-0000-4000-8000-000000000002',true);
do $$ begin
  if exists(select 1 from public.nlp_rules) or exists(select 1 from public.nlp_rule_versions) then raise exception 'staff read NLP rules'; end if;
  begin
    insert into public.nlp_rules (organization_id,rule_key,kind,intent_id,payload,created_by,updated_by)
    values ('a2920000-0000-4000-8000-000000000001','staff.word','synonym','expense.advance','{}',
    'b2920000-0000-4000-8000-000000000002','b2920000-0000-4000-8000-000000000002');
    raise exception 'staff wrote NLP rule';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub','b2920000-0000-4000-8000-000000000003',true);
do $$ begin
  if exists(select 1 from public.nlp_rules) then raise exception 'cross organization NLP read'; end if;
  begin
    insert into public.nlp_rules (organization_id,rule_key,kind,intent_id,payload,created_by,updated_by)
    values ('a2920000-0000-4000-8000-000000000001','cross.word','synonym','expense.advance','{}',
    'b2920000-0000-4000-8000-000000000003','b2920000-0000-4000-8000-000000000003');
    raise exception 'cross organization NLP write';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub','b2920000-0000-4000-8000-000000000001',true);
delete from public.nlp_rules where rule_key='advance.word';
do $$ begin
  if (select count(*) from public.nlp_rule_versions where rule_id='c2920000-0000-4000-8000-000000000001') <> 3 then raise exception 'delete history missing'; end if;
end $$;
reset role;
set local role anon;
do $$ begin
  begin perform 1 from public.nlp_rules; raise exception 'anon NLP read accepted';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
rollback;
