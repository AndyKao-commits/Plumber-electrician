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
insert into public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status) values
 ('e2190000-0000-4000-8000-000000000001','a2190000-0000-4000-8000-000000000001','b2190000-0000-4000-8000-000000000003','c2190000-0000-4000-8000-000000000001','a2190000-0000-4000-8000-000000000001/b2190000-0000-4000-8000-000000000003/photo.jpg','app','linked');
insert into storage.objects(bucket_id,name) values ('site-photos','a2190000-0000-4000-8000-000000000001/b2190000-0000-4000-8000-000000000003/photo.jpg');
-- The other site uses the same path as a financial attachment.
update public.expense_reports set receipt_photo_path='a2190000-0000-4000-8000-000000000001/b2190000-0000-4000-8000-000000000003/photo.jpg' where id='d2190000-0000-4000-8000-000000000002';
do $ begin
 if has_function_privilege('anon','public.get_site_purge_inventory(uuid)','execute') or has_function_privilege('service_role','public.get_site_purge_inventory(uuid)','execute') then raise exception 'inventory grant leak'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','b2190000-0000-4000-8000-000000000001',true);
do $test$
declare v jsonb;
begin
 v:=public.get_site_purge_inventory('c2190000-0000-4000-8000-000000000001');
 if v->>'inventory_only' is distinct from 'true' or v->>'storage_verified' is distinct from 'false' or v->>'exact_site_href_notices' is distinct from '1' then raise exception 'incorrect inventory metadata: %',v; end if;
 if v->'known_attachment_inventory'->>'known_distinct_paths' is distinct from '1'
 or v->'known_attachment_inventory'->>'catalog_present' is distinct from '1'
 or v->'known_attachment_inventory'->>'shared_or_conflicting' is distinct from '1' then raise exception 'attachment inventory mismatch: %',v->'known_attachment_inventory'; end if;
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

-- Internal helper is not a released API; test it only from the CI database
-- owner using synthetic data and a real application identity in JWT claims.
begin;
insert into public.organizations(id,name) values('a2200000-0000-4000-8000-000000000001','CI field purge');
insert into public.profiles(id,organization_id,name,role,access_template) values
 ('b2200000-0000-4000-8000-000000000001','a2200000-0000-4000-8000-000000000001','CI boss','boss','owner'),
 ('b2200000-0000-4000-8000-000000000002','a2200000-0000-4000-8000-000000000001','CI worker','employee','member');
insert into public.sites(id,organization_id,name) values
 ('c2200000-0000-4000-8000-000000000001','a2200000-0000-4000-8000-000000000001','CI target'),
 ('c2200000-0000-4000-8000-000000000002','a2200000-0000-4000-8000-000000000001','CI keep');
insert into public.construction_reports(id,organization_id,site_id,author_id,body) values
 ('d2200000-0000-4000-8000-000000000001','a2200000-0000-4000-8000-000000000001','c2200000-0000-4000-8000-000000000001','b2200000-0000-4000-8000-000000000002','CI target report'),
 ('d2200000-0000-4000-8000-000000000002','a2200000-0000-4000-8000-000000000001','c2200000-0000-4000-8000-000000000002','b2200000-0000-4000-8000-000000000002','CI other report');

insert into public.site_members(organization_id,site_id,user_id) values
 ('a2200000-0000-4000-8000-000000000001','c2200000-0000-4000-8000-000000000001','b2200000-0000-4000-8000-000000000002');
insert into public.notices(id,organization_id,user_id,kind,title,detail,status,unread,href) values
 ('e2200000-0000-4000-8000-000000000001','a2200000-0000-4000-8000-000000000001','b2200000-0000-4000-8000-000000000002','todo','CI delete','','open',true,'/sites/c2200000-0000-4000-8000-000000000001'),
 ('e2200000-0000-4000-8000-000000000002','a2200000-0000-4000-8000-000000000001','b2200000-0000-4000-8000-000000000002','todo','CI keep','','open',true,'/sites/c2200000-0000-4000-8000-000000000002');
insert into public.site_defects(id,organization_id,site_id,reported_by,title,status) values
 ('f2200000-0000-4000-8000-000000000001','a2200000-0000-4000-8000-000000000001','c2200000-0000-4000-8000-000000000001','b2200000-0000-4000-8000-000000000002','CI defect','closed');
select set_config('request.jwt.claim.sub','b2200000-0000-4000-8000-000000000001',true);
do $test$
declare p jsonb; sid uuid:='c2200000-0000-4000-8000-000000000001';
begin
 if has_function_privilege('authenticated','private.purge_site_field_only_atomic(uuid,text,jsonb)','execute') or has_function_privilege('anon','private.purge_site_field_only_atomic(uuid,text,jsonb)','execute') or has_function_privilege('service_role','private.purge_site_field_only_atomic(uuid,text,jsonb)','execute') then raise exception 'partial purge exposed'; end if;
 p:=public.get_site_purge_inventory(sid);
 begin perform private.purge_site_field_only_atomic(sid,'wrong',p); raise exception 'wrong confirmation accepted'; exception when raise_exception then if sqlerrm not like '%名稱確認不符%' then raise; end if; end;
 insert into public.notices(organization_id,user_id,kind,title,detail,status,unread,href) values
 ('a2200000-0000-4000-8000-000000000001','b2200000-0000-4000-8000-000000000002','todo','CI new','','open',true,'/sites/c2200000-0000-4000-8000-000000000001');
 begin perform private.purge_site_field_only_atomic(sid,'CI target',p); raise exception 'stale plan accepted'; exception when raise_exception then if sqlerrm not like '%重新預覽%' then raise; end if; end;
 p:=public.get_site_purge_inventory(sid);
 if private.purge_site_field_only_atomic(sid,'CI target',p) is distinct from sid then raise exception 'field purge did not return site'; end if;
 if exists(select 1 from public.sites where id=sid)
 or exists(select 1 from public.construction_reports where site_id=sid)
 or exists(select 1 from public.site_members where site_id=sid)
 or exists(select 1 from public.site_defects where site_id=sid)
 or exists(select 1 from public.notices where href='/sites/'||sid::text) then raise exception 'field rows survived'; end if;
 if not exists(select 1 from public.sites where id='c2200000-0000-4000-8000-000000000002')
 or not exists(select 1 from public.construction_reports where id='d2200000-0000-4000-8000-000000000002')
 or not exists(select 1 from public.notices where id='e2200000-0000-4000-8000-000000000002')
 or not exists(select 1 from public.profiles where id='b2200000-0000-4000-8000-000000000002')
 or not exists(select 1 from public.audit_logs where action='site.delete' and target_id=sid::text) then raise exception 'shared row or audit lost'; end if;
end $test$;
rollback;
