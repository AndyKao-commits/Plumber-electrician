-- Synthetic CI only. Inventory must not mutate any business rows.
begin;
insert into public.organizations(id,name) values
 ('a2190000-0000-4000-8000-000000000001','CI inventory A'),
 ('a2190000-0000-4000-8000-000000000002','CI inventory B');
insert into public.profiles(id,organization_id,name,role,access_template) values
 ('b2190000-0000-4000-8000-000000000001','a2190000-0000-4000-8000-000000000001','CI manager','boss','owner'),
 ('b2190000-0000-4000-8000-000000000002','a2190000-0000-4000-8000-000000000001','CI delegate','employee','owner'),
 ('b2190000-0000-4000-8000-000000000003','a2190000-0000-4000-8000-000000000001','CI worker','employee','member'),
 ('b2190000-0000-4000-8000-000000000004','a2190000-0000-4000-8000-000000000002','CI outside manager','boss','owner');
insert into public.sites(id,organization_id,name) values
 ('c2190000-0000-4000-8000-000000000001','a2190000-0000-4000-8000-000000000001','CI site A'),
 ('c2190000-0000-4000-8000-000000000002','a2190000-0000-4000-8000-000000000001','CI other site'),
 ('c2190000-0000-4000-8000-000000000003','a2190000-0000-4000-8000-000000000002','CI outside site');
insert into public.expense_reports(id,organization_id,site_id,site_name,item,amount,status,reported_by,reported_by_name) values
 ('d2190000-0000-4000-8000-000000000001','a2190000-0000-4000-8000-000000000001','c2190000-0000-4000-8000-000000000001','CI A','CI expense',100,'pending_review','b2190000-0000-4000-8000-000000000003','CI worker'),
 ('d2190000-0000-4000-8000-000000000002','a2190000-0000-4000-8000-000000000001','c2190000-0000-4000-8000-000000000002','CI other','CI expense',200,'pending_review','b2190000-0000-4000-8000-000000000003','CI worker');
insert into public.notices(organization_id,user_id,kind,title,detail,status,unread,href) values
 ('a2190000-0000-4000-8000-000000000001','b2190000-0000-4000-8000-000000000003','todo','CI todo','','open',true,'/sites/c2190000-0000-4000-8000-000000000001'),
 ('a2190000-0000-4000-8000-000000000001','b2190000-0000-4000-8000-000000000003','todo','CI other','','open',true,'/sites/c2190000-0000-4000-8000-000000000002');
do $$ begin
 if has_function_privilege('anon','public.get_site_purge_inventory(uuid)','execute') or has_function_privilege('service_role','public.get_site_purge_inventory(uuid)','execute') then raise exception 'inventory grant leak'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','b2190000-0000-4000-8000-000000000001',true);
do $test$
declare v jsonb;
begin
 v:=public.get_site_purge_inventory('c2190000-0000-4000-8000-000000000001');
 if v->>'inventory_only' is distinct from 'true' or v->>'storage_verified' is distinct from 'false' or v->>'exact_site_href_notices' is distinct from '1' then raise exception 'incorrect inventory metadata: %',v; end if;
 if not exists(select 1 from jsonb_array_elements(v->'fk_paths') x where x->>'path'='expense_reports.site_id' and x->>'count'='1' and x->>'depth'='1') then raise exception 'expense count incorrect'; end if;
 if not exists(select 1 from jsonb_array_elements(v->'fk_paths') x where x->>'path'='expense_reports.site_id -> employee_advances.expense_report_id' and x->>'depth'='2') then raise exception 'indirect FK path missing'; end if;
 begin perform public.get_site_purge_inventory('c2190000-0000-4000-8000-000000000003'); raise exception 'cross-org inventory allowed'; exception when insufficient_privilege then null; end;
end $test$;
select set_config('request.jwt.claim.sub','b2190000-0000-4000-8000-000000000002',true);
do $$ begin
 if public.get_site_purge_inventory('c2190000-0000-4000-8000-000000000001')->>'site_id' is distinct from 'c2190000-0000-4000-8000-000000000001' then raise exception 'delegate inventory rejected'; end if;
end $$;
select set_config('request.jwt.claim.sub','b2190000-0000-4000-8000-000000000003',true);
do $$ begin
 begin perform public.get_site_purge_inventory('c2190000-0000-4000-8000-000000000001'); raise exception 'worker saw sensitive inventory'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
 if (select count(*) from public.sites where organization_id='a2190000-0000-4000-8000-000000000001')<>2 or (select count(*) from public.expense_reports where organization_id='a2190000-0000-4000-8000-000000000001')<>2 then raise exception 'inventory mutated data'; end if;
end $$;
rollback;
