begin;
insert into public.organizations(id,name) values
('a2890000-0000-4000-8000-000000000001','CI ERP A'),
('a2890000-0000-4000-8000-000000000002','CI ERP B');
insert into public.profiles(id,organization_id,name,role,access_template,account_status) values
('b2890000-0000-4000-8000-000000000001','a2890000-0000-4000-8000-000000000001','CI owner','boss','owner','active'),
('b2890000-0000-4000-8000-000000000002','a2890000-0000-4000-8000-000000000001','CI supervisor','employee','admin','active'),
('b2890000-0000-4000-8000-000000000003','a2890000-0000-4000-8000-000000000001','CI worker','employee','member','active'),
('b2890000-0000-4000-8000-000000000004','a2890000-0000-4000-8000-000000000001','CI disabled','employee','owner','disabled'),
('b2890000-0000-4000-8000-000000000005','a2890000-0000-4000-8000-000000000002','CI outsider','boss','owner','active'),
('b2890000-0000-4000-8000-000000000006','a2890000-0000-4000-8000-000000000001','CI delegate','employee','owner','active');
insert into public.customers(id,organization_id,name,created_by) values
('c2890000-0000-4000-8000-000000000001','a2890000-0000-4000-8000-000000000001','CI historical customer','b2890000-0000-4000-8000-000000000001');
do $test$ declare t text; r text; p text;
begin
 foreach t in array array['customers','customer_contacts','customer_site_links','repair_cases','repair_assignments','repair_visits','warranties','warranty_assessments','complaints','related_repair_cases','material_usages','material_units','material_serials','stock_locations','stock_balances','stock_reservations','stock_movements','suppliers'] loop
  if to_regclass(format('public.%I',t)) is null then raise exception 'CI fixture missing %',t; end if;
  foreach r in array array['anon','authenticated'] loop
   foreach p in array array['INSERT','UPDATE','DELETE','TRUNCATE'] loop
    if has_table_privilege(r,format('public.%I',t),p) then raise exception 'Unexpected legacy privilege % % %',r,t,p; end if;
   end loop;
  end loop;
 end loop;
end $test$;
set local role authenticated;
do $test$ declare i int; t text; visible boolean;
begin
 for i in 1..6 loop
  perform set_config('request.jwt.claim.sub','b2890000-0000-4000-8000-00000000000'||i,true);
  visible := i in (1,2,3,6);
  if exists(select 1 from public.customers where id='c2890000-0000-4000-8000-000000000001') <> visible then raise exception 'historical customer read boundary failed for actor %',i; end if;
  foreach t in array array['customers','customer_contacts','customer_site_links','repair_cases','repair_assignments','repair_visits','warranties','warranty_assessments','complaints','related_repair_cases','material_usages','material_units','material_serials','stock_locations','stock_balances','stock_reservations','stock_movements','suppliers'] loop
   begin execute format('insert into public.%I default values',t); raise exception 'legacy insert accepted %',t; exception when insufficient_privilege then null; end;
   begin execute format('update public.%I set organization_id=organization_id where false',t); raise exception 'legacy update accepted %',t; exception when insufficient_privilege then null; end;
   begin execute format('delete from public.%I where false',t); raise exception 'legacy delete accepted %',t; exception when insufficient_privilege then null; end;
  end loop;
 end loop;
end $test$;
reset role;
set local role anon;
do $test$ begin
 begin
  if exists(select 1 from public.customers where id='c2890000-0000-4000-8000-000000000001') then raise exception 'anon read accepted'; end if;
 exception when insufficient_privilege then null; end;
end $test$;
reset role;
do $test$ begin
 if not exists(select 1 from public.customers where id='c2890000-0000-4000-8000-000000000001' and name='CI historical customer') then raise exception 'historical fixture altered'; end if;
end $test$;
rollback;
