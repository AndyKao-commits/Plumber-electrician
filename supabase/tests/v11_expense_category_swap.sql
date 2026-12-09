begin;
insert into public.organizations(id,name) values('a2300000-0000-4000-8000-000000000001','CI categories'),('a2300000-0000-4000-8000-000000000002','CI outside');
insert into public.profiles(id,organization_id,name,role,access_template) values
('b2300000-0000-4000-8000-000000000001','a2300000-0000-4000-8000-000000000001','CI owner','boss','owner'),
('b2300000-0000-4000-8000-000000000002','a2300000-0000-4000-8000-000000000001','CI delegate','employee','owner'),
('b2300000-0000-4000-8000-000000000003','a2300000-0000-4000-8000-000000000001','CI supervisor','employee','admin'),
('b2300000-0000-4000-8000-000000000004','a2300000-0000-4000-8000-000000000001','CI staff','employee','member');
insert into public.expense_categories(id,organization_id,name,sort_order) values
('c2300000-0000-4000-8000-000000000001','a2300000-0000-4000-8000-000000000001','CI A',10),
('c2300000-0000-4000-8000-000000000002','a2300000-0000-4000-8000-000000000001','CI B',20),
('c2300000-0000-4000-8000-000000000003','a2300000-0000-4000-8000-000000000002','CI outside',30);
do $$ begin
 if has_function_privilege('anon','public.swap_expense_category_order_atomic(uuid,uuid,integer,integer)','execute') then raise exception 'anonymous sort RPC'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','b2300000-0000-4000-8000-000000000002',true);
do $$ begin
 if public.swap_expense_category_order_atomic('c2300000-0000-4000-8000-000000000001','c2300000-0000-4000-8000-000000000002',10,20)<>2 then raise exception 'delegate swap failed'; end if;
 begin perform public.swap_expense_category_order_atomic('c2300000-0000-4000-8000-000000000001','c2300000-0000-4000-8000-000000000002',10,20); raise exception 'stale sort accepted'; exception when raise_exception then if sqlerrm not like '%分類排序已變更%' then raise; end if; end;
 begin perform public.swap_expense_category_order_atomic('c2300000-0000-4000-8000-000000000001','c2300000-0000-4000-8000-000000000003',20,30); raise exception 'cross org accepted'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b2300000-0000-4000-8000-000000000003',true);
do $$ begin
 begin perform public.swap_expense_category_order_atomic('c2300000-0000-4000-8000-000000000001','c2300000-0000-4000-8000-000000000002',20,10); raise exception 'supervisor swap accepted'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b2300000-0000-4000-8000-000000000004',true);
do $$ begin
 begin perform public.swap_expense_category_order_atomic('c2300000-0000-4000-8000-000000000001','c2300000-0000-4000-8000-000000000002',20,10); raise exception 'staff swap accepted'; exception when insufficient_privilege then null; end;
end $$;
reset role;
create function pg_temp.fail_ci_category_audit() returns trigger language plpgsql as $f$ begin
 if new.action='expense_category.reorder' and new.organization_id='a2300000-0000-4000-8000-000000000001' then raise exception 'CI late audit failure' using errcode='23514'; end if;
 return new;
end $f$;
create trigger ci_fail_category_audit before insert on public.audit_logs for each row execute function pg_temp.fail_ci_category_audit();
set local role authenticated;
select set_config('request.jwt.claim.sub','b2300000-0000-4000-8000-000000000001',true);
do $$ begin
 begin perform public.swap_expense_category_order_atomic('c2300000-0000-4000-8000-000000000001','c2300000-0000-4000-8000-000000000002',20,10); raise exception 'late failure ignored'; exception when check_violation then null; end;
 if (select sort_order from public.expense_categories where id='c2300000-0000-4000-8000-000000000001')<>20 or (select sort_order from public.expense_categories where id='c2300000-0000-4000-8000-000000000002')<>10 then raise exception 'swap rollback failed'; end if;
 if (select count(*) from public.audit_logs where action='expense_category.reorder')<>1 then raise exception 'audit mismatch'; end if;
end $$;
reset role;
rollback;
