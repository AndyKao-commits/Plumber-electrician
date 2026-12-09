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
select set_config('request.jwt.claim.sub','b2190000-0000-4000-8000-000000000001',true);
do $media_test$
declare p jsonb; v jsonb; v2 jsonb; sid uuid:='c2190000-0000-4000-8000-000000000001';
begin
 if has_function_privilege('authenticated','private.site_purge_media_plan(uuid)','execute')
 or has_function_privilege('anon','private.site_purge_media_plan(uuid)','execute')
 or has_function_privilege('service_role','private.site_purge_media_plan(uuid)','execute') then raise exception 'private media paths exposed'; end if;
 p:=private.site_purge_media_plan(sid);
 if p->'paths'->0->>'disposition' is distinct from 'preserve_shared' then raise exception 'shared media not preserved'; end if;
 v:=public.get_site_purge_inventory(sid);
 if v::text like '%/photo.jpg%' then raise exception 'public inventory exposed a storage path'; end if;
 -- Remove the cross-site reference in this rolled-back fixture only.
 update public.expense_reports set receipt_photo_path=null where id='d2190000-0000-4000-8000-000000000002';
 p:=private.site_purge_media_plan(sid);
 if p->'paths'->0->>'disposition' is distinct from 'eligible' then raise exception 'exclusive registered media not eligible'; end if;
 v:=public.get_site_purge_inventory(sid);
 -- A changed deletion intent must invalidate a same-count preview.
 update public.photo_uploads set deletion_requested_at=now(),deletion_requested_by=auth.uid() where id='e2190000-0000-4000-8000-000000000001';
 v2:=public.get_site_purge_inventory(sid);
 if v2->'known_attachment_inventory'->>'known_distinct_paths' is distinct from v->'known_attachment_inventory'->>'known_distinct_paths'
 or v2->'known_attachment_inventory'->>'scope_fingerprint' is not distinct from v->'known_attachment_inventory'->>'scope_fingerprint'
 or v2->'known_attachment_inventory'->>'manual_review_paths' is distinct from '1' then raise exception 'same-count media identity change missed'; end if;
 begin perform private.purge_site_field_only_atomic(sid,'CI site A',v); raise exception 'stale media plan accepted';
 exception when raise_exception then if sqlerrm not like '%重新預覽%' then raise; end if; end;
 if not exists(select 1 from storage.objects where bucket_id='site-photos' and name='a2190000-0000-4000-8000-000000000001/b2190000-0000-4000-8000-000000000003/photo.jpg') then raise exception 'inventory touched storage'; end if;
end $media_test$;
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
insert into public.quotations(id,organization_id,project_id,title,tax_mode,workflow_status,quote_number,created_by) values
 ('d2210000-0000-4000-8000-000000000001',public.current_user_org_id(),'c2200000-0000-4000-8000-000000000001','CI draft','zero','editing','CI-PURGE-DRAFT',auth.uid()),
 ('d2210000-0000-4000-8000-000000000002',public.current_user_org_id(),'c2200000-0000-4000-8000-000000000002','CI other','zero','editing','CI-PURGE-KEEP',auth.uid());
insert into public.quotation_items(organization_id,quotation_id,line_no,description) values(public.current_user_org_id(),'d2210000-0000-4000-8000-000000000001',1,'CI item');
insert into public.expense_reports(id,organization_id,site_id,site_name,item,amount,status,reported_by,reported_by_name) values
 ('d2220000-0000-4000-8000-000000000001',public.current_user_org_id(),'c2200000-0000-4000-8000-000000000001','CI target','CI expense',100,'pending_review',auth.uid(),'CI boss'),
 ('d2220000-0000-4000-8000-000000000002',public.current_user_org_id(),'c2200000-0000-4000-8000-000000000002','CI keep','CI expense',200,'pending_review',auth.uid(),'CI boss');
insert into public.cash_receipt_reports(id,organization_id,site_id,site_name,amount,status,reported_by,reported_by_name,quotation_id) values
 ('e2220000-0000-4000-8000-000000000001',public.current_user_org_id(),'c2200000-0000-4000-8000-000000000001','CI target',100,'pending_confirm',auth.uid(),'CI boss','d2210000-0000-4000-8000-000000000001');
insert into public.employee_advances(id,organization_id,employee_id,employee_name,site_id,item,amount,status) values
 ('f2220000-0000-4000-8000-000000000001',public.current_user_org_id(),auth.uid(),'CI boss','c2200000-0000-4000-8000-000000000001','CI advance',100,'open');

insert into public.attendance(id,organization_id,user_id,site_id,clock_in_at,clock_out_at,status,job_type) values
 ('a2250000-0000-4000-8000-000000000001',public.current_user_org_id(),'b2200000-0000-4000-8000-000000000002','c2200000-0000-4000-8000-000000000001','2026-12-01 08:00+08','2026-12-01 17:00+08','clocked_out','project');
insert into public.attendance_corrections(id,organization_id,user_id,attendance_id,proposed_clock_in_at,proposed_clock_out_at,proposed_site_id,reason) values
 ('b2250000-0000-4000-8000-000000000001',public.current_user_org_id(),'b2200000-0000-4000-8000-000000000002','a2250000-0000-4000-8000-000000000001','2026-12-01 08:00+08','2026-12-01 17:00+08','c2200000-0000-4000-8000-000000000001','CI correction');
insert into public.salary_entries(id,organization_id,user_id,user_name,period_year,period_month,entry_date,category,amount,title,status,site_id,created_by) values
 ('c2250000-0000-4000-8000-000000000001',public.current_user_org_id(),'b2200000-0000-4000-8000-000000000002','CI worker',2026,12,'2026-12-01','case_bonus',100,'CI site salary','confirmed','c2200000-0000-4000-8000-000000000001',auth.uid());
update public.salary_entries set source='attendance_daily',attendance_date='2026-12-01',day_fraction=1 where id='c2250000-0000-4000-8000-000000000001';
select public.confirm_salary_statement('b2200000-0000-4000-8000-000000000002',2026,12);

-- Force a late site-delete failure after all children were deleted, then
-- verify the subtransaction restores both finance and field data.
create function pg_temp.ci_reject_site_purge() returns trigger language plpgsql as $fail$
begin raise exception 'CI late site deletion failure'; end $fail$;
create trigger ci_reject_site_purge before delete on public.sites for each row execute function pg_temp.ci_reject_site_purge();
do $test$
declare p jsonb;
begin
 p:=public.get_site_purge_inventory('c2200000-0000-4000-8000-000000000001');
 begin perform private.purge_site_field_only_atomic('c2200000-0000-4000-8000-000000000001','CI target',p); raise exception 'late failure not raised';
 exception when raise_exception then if sqlerrm<>'CI late site deletion failure' then raise; end if; end;
 if not exists(select 1 from public.expense_reports where id='d2220000-0000-4000-8000-000000000001')
 or not exists(select 1 from public.quotation_items where quotation_id='d2210000-0000-4000-8000-000000000001')
 or not exists(select 1 from public.construction_reports where id='d2200000-0000-4000-8000-000000000001')
 or not exists(select 1 from public.attendance where id='a2250000-0000-4000-8000-000000000001')
 or not exists(select 1 from public.salary_entries where id='c2250000-0000-4000-8000-000000000001')
 or not exists(select 1 from public.salary_statements where employee_id='b2200000-0000-4000-8000-000000000002')
 or exists(select 1 from public.audit_logs where action='site.delete' and target_id='c2200000-0000-4000-8000-000000000001')
 then raise exception 'late finance purge rollback failed'; end if;
end $test$;
drop trigger ci_reject_site_purge on public.sites;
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
 update public.expense_reports set amount=101 where id='d2220000-0000-4000-8000-000000000001';
 begin perform private.purge_site_field_only_atomic(sid,'CI target',p); raise exception 'changed finance accepted'; exception when raise_exception then if sqlerrm not like '%重新預覽%' then raise; end if; end;
 -- Record a real same-day visit while the shift is open, then clock out.
 insert into public.attendance(id,organization_id,user_id,site_id,clock_in_at,status,job_type) values
 ('a2250000-0000-4000-8000-000000000002',public.current_user_org_id(),'b2200000-0000-4000-8000-000000000002',sid,now(),'clocked_in','project');
 insert into public.location_checkins(id,organization_id,user_id,site_id,source,attendance_id,recorded_at) values
 ('d2250000-0000-4000-8000-000000000001',public.current_user_org_id(),'b2200000-0000-4000-8000-000000000002','c2200000-0000-4000-8000-000000000002','attendance_site','a2250000-0000-4000-8000-000000000002',now()),
 ('d2250000-0000-4000-8000-000000000002',public.current_user_org_id(),'b2200000-0000-4000-8000-000000000002',sid,'attendance_site','a2250000-0000-4000-8000-000000000002',now());
 update public.attendance set status='clocked_out',clock_out_at=now() where id='a2250000-0000-4000-8000-000000000002';
 -- New version includes another site's entry and a real employee-level payment.
 insert into public.salary_entries(id,organization_id,user_id,user_name,period_year,period_month,entry_date,category,amount,title,status,site_id,created_by) values
 ('c2250000-0000-4000-8000-000000000002',public.current_user_org_id(),'b2200000-0000-4000-8000-000000000002','CI worker',2026,12,'2026-12-02','case_bonus',300,'CI other salary','confirmed','c2200000-0000-4000-8000-000000000002',auth.uid());
 insert into public.salary_payments(id,organization_id,employee_id,employee_name,settlement_year,settlement_month,amount,paid_on,created_by) values
 ('e2250000-0000-4000-8000-000000000001',public.current_user_org_id(),'b2200000-0000-4000-8000-000000000002','CI worker',2026,12,250,'2026-12-02',auth.uid());
 perform public.confirm_salary_statement('b2200000-0000-4000-8000-000000000002',2026,12);
 p:=public.get_site_purge_inventory(sid);
 if private.purge_site_field_only_atomic(sid,'CI target',p) is distinct from sid then raise exception 'field purge did not return site'; end if;
 if exists(select 1 from public.sites where id=sid)
 or exists(select 1 from public.construction_reports where site_id=sid)
 or exists(select 1 from public.site_members where site_id=sid)
 or exists(select 1 from public.site_defects where site_id=sid)
 or exists(select 1 from public.notices where href='/sites/'||sid::text) then raise exception 'field rows survived'; end if;
 if exists(select 1 from public.quotations where id='d2210000-0000-4000-8000-000000000001')
 or exists(select 1 from public.quotation_items where quotation_id='d2210000-0000-4000-8000-000000000001')

 or exists(select 1 from public.expense_reports where id='d2220000-0000-4000-8000-000000000001')
 or exists(select 1 from public.cash_receipt_reports where id='e2220000-0000-4000-8000-000000000001')
 or exists(select 1 from public.employee_advances where id='f2220000-0000-4000-8000-000000000001')
 then raise exception 'draft finance rows survived'; end if;
 if not exists(select 1 from public.attendance where id='a2250000-0000-4000-8000-000000000001' and site_id is null and clock_in_at='2026-12-01 08:00+08' and clock_out_at='2026-12-01 17:00+08' and status='clocked_out')
 or not exists(select 1 from public.attendance_corrections where id='b2250000-0000-4000-8000-000000000001' and attendance_id='a2250000-0000-4000-8000-000000000001' and proposed_site_id is null and status='pending' and proposed_clock_in_at='2026-12-01 08:00+08' and proposed_clock_out_at='2026-12-01 17:00+08')
 or not exists(select 1 from public.salary_entries where id='c2250000-0000-4000-8000-000000000001' and site_id is null and amount=100 and status='confirmed' and source='attendance_daily' and day_fraction=1)
 or not exists(select 1 from public.salary_statements where employee_id='b2200000-0000-4000-8000-000000000002' and version=1 and jsonb_array_length(entries)=1 and (entries->0->>'amount')::numeric=100) then raise exception 'person-level attendance or salary lost'; end if;
 if not exists(select 1 from public.attendance where id='a2250000-0000-4000-8000-000000000002' and site_id is null and clock_out_at=clock_in_at and status='clocked_out')
 or not exists(select 1 from public.location_checkins where id='d2250000-0000-4000-8000-000000000001' and attendance_id='a2250000-0000-4000-8000-000000000002')
 or not exists(select 1 from public.location_checkins where id='d2250000-0000-4000-8000-000000000002' and site_id is null and attendance_id='a2250000-0000-4000-8000-000000000002' and label='CI target')
 or not exists(select 1 from public.salary_entries where id='c2250000-0000-4000-8000-000000000002' and amount=300)
 or not exists(select 1 from public.salary_payments where id='e2250000-0000-4000-8000-000000000001' and amount=250)
 or not exists(select 1 from public.salary_statements where employee_id='b2200000-0000-4000-8000-000000000002' and version=2
  and jsonb_array_length(entries)=2
  and exists(select 1 from jsonb_array_elements(entries) x where x->>'id'='c2250000-0000-4000-8000-000000000001' and (x->>'amount')::numeric=100)
  and exists(select 1 from jsonb_array_elements(entries) x where x->>'id'='c2250000-0000-4000-8000-000000000002' and (x->>'amount')::numeric=300)
  and jsonb_array_length(payments)=1 and (payments->0->>'amount')::numeric=250)
 then raise exception 'shared attendance or salary changed incorrectly'; end if;
 if not exists(select 1 from public.expense_reports where id='d2220000-0000-4000-8000-000000000002')
 or not exists(select 1 from public.quotations where id='d2210000-0000-4000-8000-000000000002') then raise exception 'unrelated finance lost'; end if;
 begin perform private.purge_site_field_only_atomic(sid,'CI target',p); raise exception 'duplicate delete accepted'; exception when insufficient_privilege then null; end;
 if not exists(select 1 from public.sites where id='c2200000-0000-4000-8000-000000000002')
 or not exists(select 1 from public.construction_reports where id='d2200000-0000-4000-8000-000000000002')
 or not exists(select 1 from public.notices where id='e2200000-0000-4000-8000-000000000002')
 or not exists(select 1 from public.profiles where id='b2200000-0000-4000-8000-000000000002')
 or not exists(select 1 from public.audit_logs where action='site.delete' and target_id=sid::text) then raise exception 'shared row or audit lost'; end if;
end $test$;
rollback;

-- Valid formal lifecycle: accepted quote -> milestone -> issued document.
-- Existing guards remain authoritative until a reviewed retention path is ready.
begin;
insert into public.organizations(id,name) values
 ('a2230000-0000-4000-8000-000000000001','CI formal purge'),
 ('a2230000-0000-4000-8000-000000000002','CI outside');
insert into public.profiles(id,organization_id,name,role,access_template,account_status) values
 ('b2230000-0000-4000-8000-000000000001','a2230000-0000-4000-8000-000000000001','CI manager','boss','owner','active'),
 ('b2230000-0000-4000-8000-000000000002','a2230000-0000-4000-8000-000000000001','CI worker','employee','member','active'),
 ('b2230000-0000-4000-8000-000000000003','a2230000-0000-4000-8000-000000000002','CI outsider','boss','owner','active');
select set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000001',true);
insert into public.sites(id,organization_id,name) values
 ('c2230000-0000-4000-8000-000000000001',public.current_user_org_id(),'CI formal'),
 ('c2230000-0000-4000-8000-000000000002',public.current_user_org_id(),'CI other site');
insert into public.quotations(id,organization_id,project_id,title,tax_mode,workflow_status,quote_number,created_by) values
 ('d2230000-0000-4000-8000-000000000001',public.current_user_org_id(),'c2230000-0000-4000-8000-000000000001','CI accepted','zero','accepted','CI-FORMAL-PURGE',auth.uid()),
 ('d2230000-0000-4000-8000-000000000002',public.current_user_org_id(),'c2230000-0000-4000-8000-000000000002','CI other accepted','zero','accepted','CI-FORMAL-OTHER',auth.uid());
insert into public.quotation_versions(id,organization_id,quotation_id,version_no,quote_number,snapshot,exported_by) values
 ('e2230000-0000-4000-8000-000000000001',public.current_user_org_id(),'d2230000-0000-4000-8000-000000000001',1,'CI-FORMAL-PURGE','{"original":100}'::jsonb,auth.uid());
insert into public.billing_milestones(id,organization_id,quotation_id,code,title,planned_amount,status,created_by) values
 ('f2230000-0000-4000-8000-000000000001',public.current_user_org_id(),'d2230000-0000-4000-8000-000000000001','CI-FORMAL','CI milestone',100,'billed',auth.uid()),
 ('f2230000-0000-4000-8000-000000000002',public.current_user_org_id(),'d2230000-0000-4000-8000-000000000002','CI-OTHER','CI other milestone',100,'billed',auth.uid());
insert into public.billing_documents(id,organization_id,quotation_id,milestone_id,document_number,title,status,tax_mode,amount_before_tax,amount_after_tax,snapshot,created_by) values
 ('a2240000-0000-4000-8000-000000000001',public.current_user_org_id(),'d2230000-0000-4000-8000-000000000001','f2230000-0000-4000-8000-000000000001','CI-FORMAL-DOC','CI issued','issued','zero',100,100,'{"original":100}'::jsonb,auth.uid()),
 ('a2240000-0000-4000-8000-000000000002',public.current_user_org_id(),'d2230000-0000-4000-8000-000000000002','f2230000-0000-4000-8000-000000000002','CI-OTHER-DOC','CI other issued','issued','zero',100,100,'{"original":100}'::jsonb,auth.uid());
insert into public.customer_payments(id,organization_id,quotation_id,payment_number,amount,method,status,created_by) values
 ('b2240000-0000-4000-8000-000000000001',public.current_user_org_id(),'d2230000-0000-4000-8000-000000000001','CI-FORMAL-PAY',100,'cash','confirmed',auth.uid());
insert into public.payment_allocations(id,organization_id,payment_id,billing_document_id,amount,created_by) values
 ('c2240000-0000-4000-8000-000000000001',public.current_user_org_id(),'b2240000-0000-4000-8000-000000000001','a2240000-0000-4000-8000-000000000001',50,auth.uid());
insert into public.customer_advances(id,organization_id,quotation_id,advance_number,amount,remaining_amount,created_by) values
 ('e2240000-0000-4000-8000-000000000001',public.current_user_org_id(),'d2230000-0000-4000-8000-000000000001','CI-PURGE-ADV',100,80,auth.uid());
insert into public.advance_applications(id,organization_id,advance_id,billing_document_id,amount,created_by) values
 ('e2240000-0000-4000-8000-000000000002',public.current_user_org_id(),'e2240000-0000-4000-8000-000000000001','a2240000-0000-4000-8000-000000000001',20,auth.uid());
insert into public.customer_refunds(id,organization_id,quotation_id,payment_id,refund_number,amount,method,reason,created_by) values
 ('e2240000-0000-4000-8000-000000000003',public.current_user_org_id(),'d2230000-0000-4000-8000-000000000001','b2240000-0000-4000-8000-000000000001','CI-PURGE-REFUND',10,'cash','CI refund',auth.uid());
insert into public.customer_credit_notes(id,organization_id,quotation_id,billing_document_id,credit_number,amount,reason,created_by) values
 ('e2240000-0000-4000-8000-000000000004',public.current_user_org_id(),'d2230000-0000-4000-8000-000000000001','a2240000-0000-4000-8000-000000000001','CI-PURGE-CREDIT',5,'CI credit',auth.uid());
-- Exercise actual settlement and receipt linkage, not fabricated states.
insert into public.employee_advances(id,organization_id,employee_id,employee_name,site_id,item,amount,status) values
 ('f2290000-0000-4000-8000-000000000001',public.current_user_org_id(),auth.uid(),'CI manager','c2230000-0000-4000-8000-000000000001','CI settled advance',75,'open');
select public.settle_employee_advances_atomic(array['f2290000-0000-4000-8000-000000000001'::uuid],null);
insert into public.cash_receipt_reports(id,organization_id,site_id,site_name,amount,status,reported_by,reported_by_name,quotation_id) values
 ('f2290000-0000-4000-8000-000000000002',public.current_user_org_id(),'c2230000-0000-4000-8000-000000000001','CI formal',100,'pending_confirm',auth.uid(),'CI manager','d2230000-0000-4000-8000-000000000001');
select public.review_cash_receipt_atomic('f2290000-0000-4000-8000-000000000002','confirm');
select public.link_receipt_payment('f2290000-0000-4000-8000-000000000002','b2240000-0000-4000-8000-000000000001','cash');
-- A legacy cross-site credit may exist because its two FKs are independent.
insert into public.customer_credit_notes(id,organization_id,quotation_id,billing_document_id,credit_number,amount,reason,created_by) values
 ('d2240000-0000-4000-8000-000000000001',public.current_user_org_id(),'d2230000-0000-4000-8000-000000000002','a2240000-0000-4000-8000-000000000001','CI-CROSS-CREDIT',10,'CI legacy reference',auth.uid());
do $formal$
declare sid uuid:='c2230000-0000-4000-8000-000000000001'; p jsonb; next_p jsonb;
begin
 p:=public.get_site_purge_inventory(sid);
 if not exists(select 1 from jsonb_array_elements(p->'fk_paths') x where x->>'path'='quotations.project_id -> billing_milestones.quotation_id -> billing_documents.milestone_id -> payment_allocations.billing_document_id' and x->>'count'='1' and x->>'depth'='4')
 or not exists(select 1 from jsonb_array_elements(p->'fk_paths') x where x->>'path'='quotations.project_id -> billing_milestones.quotation_id -> billing_documents.milestone_id -> advance_applications.billing_document_id' and x->>'count'='1' and x->>'depth'='4')
 or not exists(select 1 from jsonb_array_elements(p->'fk_paths') x where x->>'path'='quotations.project_id -> billing_milestones.quotation_id -> billing_documents.milestone_id -> customer_credit_notes.billing_document_id' and x->>'count'='2' and x->>'depth'='4')
 then raise exception 'formal four-hop inventory missing'; end if;
 if p->'finance_retention_review_counts'->>'formal_quotes' is distinct from '1'
 or p->'finance_retention_review_counts'->>'quote_versions' is distinct from '1'
 or p->'finance_retention_review_counts'->>'issued_or_void_billing' is distinct from '1'
 or p->'finance_retention_review_counts'->>'payment_allocations' is distinct from '1'
 or p->>'cross_site_finance_links' is distinct from '1'
 then raise exception 'formal dependency inventory incorrect: %',p; end if;
 update public.payment_allocations set amount=51 where id='c2240000-0000-4000-8000-000000000001';
 next_p:=public.get_site_purge_inventory(sid);
 if p->>'finance_scope_fingerprint' is not distinct from next_p->>'finance_scope_fingerprint' then raise exception 'formal payment change missed'; end if;
 begin perform private.purge_site_field_only_atomic(sid,'CI formal',p); raise exception 'stale formal scope accepted';
 exception when raise_exception then if sqlerrm not like '%重新預覽%' then raise; end if; end;
 begin perform private.purge_site_field_only_atomic(sid,'CI formal',next_p); raise exception 'unreviewed formal scope accepted';
 exception when raise_exception then if sqlerrm not like '%待確認保留或共用帳務%' then raise; end if; end;
 begin delete from public.quotation_versions where id='e2230000-0000-4000-8000-000000000001'; raise exception 'version guard removed';
 exception when raise_exception then if sqlerrm not like '%cannot be hard-deleted%' then raise; end if; end;
 begin delete from public.billing_documents where id='a2240000-0000-4000-8000-000000000001'; raise exception 'issued document guard removed';
 exception when raise_exception then if sqlerrm not like '%不可刪除%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000002',true);
 begin perform private.purge_site_field_only_atomic(sid,'CI formal',next_p); raise exception 'worker purge allowed'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000003',true);
 begin perform private.purge_site_field_only_atomic(sid,'CI formal',next_p); raise exception 'cross-org purge allowed'; exception when insufficient_privilege then null; end;
 if not exists(select 1 from public.sites where id=sid)
 or not exists(select 1 from public.quotation_versions where id='e2230000-0000-4000-8000-000000000001')
 or not exists(select 1 from public.billing_documents where id='a2240000-0000-4000-8000-000000000001')
 or not exists(select 1 from public.payment_allocations where id='c2240000-0000-4000-8000-000000000001' and amount=51)
 or not exists(select 1 from public.customer_credit_notes where id='d2240000-0000-4000-8000-000000000001')
 or exists(select 1 from public.audit_logs where action='site.delete' and target_id=sid::text)
 then raise exception 'rejected formal purge changed records'; end if;
 perform set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000001',true);
 if has_table_privilege('authenticated','private.site_finance_purge_context','insert')
 or has_table_privilege('service_role','private.site_finance_purge_context','insert')
 or has_function_privilege('authenticated','private.site_finance_purge_allowed(text,uuid,uuid)','execute')
 then raise exception 'private authorization context exposed'; end if;
 -- Remove only the intentionally inconsistent synthetic fixture, not a real shared record.
 delete from public.customer_credit_notes where id='d2240000-0000-4000-8000-000000000001';
 p:=public.get_site_purge_inventory(sid);
 if private.purge_site_field_only_atomic(sid,'CI formal',p) is distinct from sid then raise exception 'formal purge failed'; end if;
 if exists(select 1 from public.sites where id=sid)
 or exists(select 1 from public.quotation_versions where id='e2230000-0000-4000-8000-000000000001')
 or exists(select 1 from public.billing_documents where id='a2240000-0000-4000-8000-000000000001')
 or exists(select 1 from public.customer_payments where id='b2240000-0000-4000-8000-000000000001')
 or exists(select 1 from public.payment_allocations where id='c2240000-0000-4000-8000-000000000001')
 or exists(select 1 from public.employee_advances where id='f2290000-0000-4000-8000-000000000001')
 or exists(select 1 from public.expense_reports where site_id=sid)
 or exists(select 1 from public.cash_receipt_reports where id='f2290000-0000-4000-8000-000000000002')
 or exists(select 1 from public.receipt_payment_links where receipt_id='f2290000-0000-4000-8000-000000000002')
 or exists(select 1 from public.customer_advances where id='e2240000-0000-4000-8000-000000000001')
 or exists(select 1 from public.advance_applications where id='e2240000-0000-4000-8000-000000000002')
 or exists(select 1 from public.customer_refunds where id='e2240000-0000-4000-8000-000000000003')
 or exists(select 1 from public.customer_credit_notes where id='e2240000-0000-4000-8000-000000000004')
 or exists(select 1 from private.site_finance_purge_context where transaction_id=txid_current())
 or not exists(select 1 from public.billing_documents where id='a2240000-0000-4000-8000-000000000002')
 or not exists(select 1 from public.audit_logs where action='site.delete' and target_id=sid::text)
 then raise exception 'formal purge scope or audit incorrect'; end if;
 begin delete from public.billing_documents where id='a2240000-0000-4000-8000-000000000002'; raise exception 'other document guard removed';
 exception when raise_exception then if sqlerrm not like '%不可刪除%' then raise; end if; end;
end $formal$;
rollback;

-- Exact database-first cleanup receipt, isolated synthetic catalog only.
begin;
insert into public.organizations(id,name) values
 ('a2270000-0000-4000-8000-000000000001','CI attachment cleanup'),
 ('a2270000-0000-4000-8000-000000000002','CI outside cleanup');
insert into public.profiles(id,organization_id,name,role,access_template) values
 ('b2270000-0000-4000-8000-000000000001','a2270000-0000-4000-8000-000000000001','CI manager','boss','owner'),
 ('b2270000-0000-4000-8000-000000000002','a2270000-0000-4000-8000-000000000001','CI worker','employee','member'),
 ('b2270000-0000-4000-8000-000000000003','a2270000-0000-4000-8000-000000000002','CI outside','boss','owner');
insert into public.sites(id,organization_id,name) values
 ('c2270000-0000-4000-8000-000000000001','a2270000-0000-4000-8000-000000000001','CI attachment target');
insert into public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status) values
 ('d2270000-0000-4000-8000-000000000001','a2270000-0000-4000-8000-000000000001','b2270000-0000-4000-8000-000000000002','c2270000-0000-4000-8000-000000000001','a2270000-0000-4000-8000-000000000001/b2270000-0000-4000-8000-000000000002/photo.jpg','app','linked');
insert into storage.objects(id,bucket_id,name) values
 ('e2270000-0000-4000-8000-000000000001','site-photos','a2270000-0000-4000-8000-000000000001/b2270000-0000-4000-8000-000000000002/photo.jpg');
insert into public.construction_reports(id,organization_id,site_id,author_id,body,photo_upload_id) values
 ('f2270000-0000-4000-8000-000000000001','a2270000-0000-4000-8000-000000000001','c2270000-0000-4000-8000-000000000001','b2270000-0000-4000-8000-000000000002','CI report','d2270000-0000-4000-8000-000000000001');
select set_config('request.jwt.claim.sub','b2270000-0000-4000-8000-000000000001',true);
do $cleanup_test$
declare sid uuid:='c2270000-0000-4000-8000-000000000001'; p jsonb;
 path text:='a2270000-0000-4000-8000-000000000001/b2270000-0000-4000-8000-000000000002/photo.jpg';
begin
 if public.site_purge_cleanup_allowed(path) then raise exception 'uncommitted cleanup allowed'; end if;
 p:=public.get_site_purge_inventory(sid);
 if private.purge_site_field_only_atomic(sid,'CI attachment target',p) is distinct from sid then raise exception 'media purge transaction failed'; end if;
 if exists(select 1 from public.sites where id=sid)
 or exists(select 1 from public.photo_uploads where storage_path=path)
 or exists(select 1 from public.construction_reports where site_id=sid)
 or not exists(select 1 from storage.objects where bucket_id='site-photos' and name=path)
 or not public.site_purge_cleanup_allowed(path)
 then raise exception 'database-first cleanup inconsistent'; end if;
 if public.get_site_purge_cleanup(sid)->0->>'object_exists' is distinct from 'true' then raise exception 'pending object not listed'; end if;
 begin perform public.confirm_site_purge_cleanup(sid); raise exception 'premature confirmation accepted';
 exception when raise_exception then if sqlerrm not like '%尚未確認清除%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub','b2270000-0000-4000-8000-000000000002',true);
 if public.site_purge_cleanup_allowed(path) then raise exception 'worker cleanup allowed'; end if;
 begin perform public.get_site_purge_cleanup(sid); raise exception 'worker cleanup list exposed'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b2270000-0000-4000-8000-000000000003',true);
 begin perform public.get_site_purge_cleanup(sid); raise exception 'cross-org cleanup list exposed'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b2270000-0000-4000-8000-000000000001',true);
 begin insert into public.photo_uploads(organization_id,uploaded_by,storage_path,source,status)
 values(public.current_user_org_id(),'b2270000-0000-4000-8000-000000000002',path,'app','pending');
 raise exception 'reserved metadata recreated'; exception when insufficient_privilege then null; end;
 -- Catalog-only simulation of successful external Storage removal. This
 -- fixture is rolled back; production SQL never deletes storage.objects.
 delete from storage.objects where bucket_id='site-photos' and name=path;
 if public.confirm_site_purge_cleanup(sid)<>1 or public.site_purge_cleanup_allowed(path)
 or not public.site_purge_path_reserved(path) then raise exception 'cleanup confirmation inconsistent'; end if;
 if public.confirm_site_purge_cleanup(sid)<>0 then raise exception 'duplicate cleanup confirmed twice'; end if;
end $cleanup_test$;
rollback;

-- Completed LINE batch and shared financial evidence, isolated CI only.
begin;
insert into public.organizations(id,name) values('a2280000-0000-4000-8000-000000000001','CI line purge');
insert into public.profiles(id,organization_id,name,role,access_template,line_user_id) values
 ('b2280000-0000-4000-8000-000000000001','a2280000-0000-4000-8000-000000000001','CI manager','boss','owner','UCI-purge-manager'),
 ('b2280000-0000-4000-8000-000000000002','a2280000-0000-4000-8000-000000000001','CI worker','employee','member','UCI-purge-worker');
insert into public.sites(id,organization_id,name) values
 ('c2280000-0000-4000-8000-000000000001','a2280000-0000-4000-8000-000000000001','CI LINE target'),
 ('c2280000-0000-4000-8000-000000000002','a2280000-0000-4000-8000-000000000001','CI shared keep');
insert into storage.objects(bucket_id,name) values
 ('site-photos','a2280000-0000-4000-8000-000000000001/b2280000-0000-4000-8000-000000000002/primary.jpg'),
 ('site-photos','a2280000-0000-4000-8000-000000000001/b2280000-0000-4000-8000-000000000002/second.jpg'),
 ('site-photos','a2280000-0000-4000-8000-000000000001/b2280000-0000-4000-8000-000000000002/receipt-shared.jpg');
insert into public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status,batch_id) values
 ('d2280000-0000-4000-8000-000000000001','a2280000-0000-4000-8000-000000000001','b2280000-0000-4000-8000-000000000002','c2280000-0000-4000-8000-000000000001','a2280000-0000-4000-8000-000000000001/b2280000-0000-4000-8000-000000000002/primary.jpg','line','pending','e2280000-0000-4000-8000-000000000001'),
 ('d2280000-0000-4000-8000-000000000002','a2280000-0000-4000-8000-000000000001','b2280000-0000-4000-8000-000000000002','c2280000-0000-4000-8000-000000000001','a2280000-0000-4000-8000-000000000001/b2280000-0000-4000-8000-000000000002/second.jpg','line','pending','e2280000-0000-4000-8000-000000000001'),
 ('d2280000-0000-4000-8000-000000000003','a2280000-0000-4000-8000-000000000001','b2280000-0000-4000-8000-000000000002','c2280000-0000-4000-8000-000000000001','a2280000-0000-4000-8000-000000000001/b2280000-0000-4000-8000-000000000002/receipt-shared.jpg','app-receipt','linked',null);
insert into public.line_flow_drafts(id,organization_id,profile_id,line_user_id,flow_type,flow_status,current_step,draft_payload)
values('f2280000-0000-4000-8000-000000000001','a2280000-0000-4000-8000-000000000001','b2280000-0000-4000-8000-000000000002','UCI-purge-worker','purchase','collecting','confirm',
'{"kind":"expense","amount":100,"item":"CI materials","siteId":"c2280000-0000-4000-8000-000000000001","batchId":"e2280000-0000-4000-8000-000000000001","receiptPaths":["a2280000-0000-4000-8000-000000000001/b2280000-0000-4000-8000-000000000002/primary.jpg","a2280000-0000-4000-8000-000000000001/b2280000-0000-4000-8000-000000000002/second.jpg"]}');
set local role service_role;
select public.submit_line_cash_atomic('f2280000-0000-4000-8000-000000000001','a2280000-0000-4000-8000-000000000001','b2280000-0000-4000-8000-000000000002','UCI-purge-worker');
reset role;
select set_config('request.jwt.claim.sub','b2280000-0000-4000-8000-000000000001',true);
insert into public.expense_reports(id,organization_id,site_id,site_name,item,amount,status,reported_by,reported_by_name,receipt_photo_path) values
 ('a2290000-0000-4000-8000-000000000001',public.current_user_org_id(),'c2280000-0000-4000-8000-000000000002','CI shared keep','CI shared',200,'pending_review',auth.uid(),'CI manager','a2280000-0000-4000-8000-000000000001/b2280000-0000-4000-8000-000000000002/receipt-shared.jpg');
do $batch_test$
declare sid uuid:='c2280000-0000-4000-8000-000000000001'; p jsonb;
begin
 p:=public.get_site_purge_inventory(sid);
 if p->'known_attachment_inventory'->>'submitted_line_batches' is distinct from '1'
 or p->'known_attachment_inventory'->>'eligible_paths' is distinct from '2'
 or p->'known_attachment_inventory'->>'shared_or_conflicting' is distinct from '1'
 then raise exception 'batch/shared inventory mismatch: %',p->'known_attachment_inventory'; end if;
 if private.purge_site_field_only_atomic(sid,'CI LINE target',p) is distinct from sid then raise exception 'batch purge failed'; end if;
 if exists(select 1 from public.line_flow_drafts where id='f2280000-0000-4000-8000-000000000001')
 or exists(select 1 from public.photo_uploads where id in ('d2280000-0000-4000-8000-000000000001','d2280000-0000-4000-8000-000000000002'))
 or exists(select 1 from public.expense_reports where site_id=sid)
 or not exists(select 1 from public.photo_uploads where id='d2280000-0000-4000-8000-000000000003' and site_id is null)
 or not exists(select 1 from public.expense_reports where id='a2290000-0000-4000-8000-000000000001' and amount=200)
 or (select count(*) from private.site_purge_media_cleanup where site_id=sid)<>2
 or exists(select 1 from private.site_purge_media_cleanup where site_id=sid and storage_path like '%receipt-shared.jpg')
 or jsonb_array_length(public.list_pending_site_purge_cleanups())<>1
 then raise exception 'batch or shared preservation failed'; end if;
 perform set_config('request.jwt.claim.sub','b2280000-0000-4000-8000-000000000002',true);
 begin perform public.list_pending_site_purge_cleanups(); raise exception 'worker cleanup inventory exposed'; exception when insufficient_privilege then null; end;
end $batch_test$;
rollback;

-- Active explicit-site drafts are deleted with their exclusive pending media.
-- Processing drafts are not assumed safe. No service-role storage write here.
begin;
insert into public.organizations(id,name) values('a2300000-0000-4000-8000-000000000001','CI active draft purge');
insert into public.profiles(id,organization_id,name,role,access_template,line_user_id) values
 ('b2300000-0000-4000-8000-000000000001','a2300000-0000-4000-8000-000000000001','CI manager','boss','owner','UCI-active-purge-manager'),
 ('b2300000-0000-4000-8000-000000000002','a2300000-0000-4000-8000-000000000001','CI worker','employee','member','UCI-active-purge-worker');
insert into public.sites(id,organization_id,name) values
 ('c2300000-0000-4000-8000-000000000001','a2300000-0000-4000-8000-000000000001','CI active target'),
 ('c2300000-0000-4000-8000-000000000002','a2300000-0000-4000-8000-000000000001','CI active keep');
insert into storage.objects(bucket_id,name) values
 ('site-photos','a2300000-0000-4000-8000-000000000001/b2300000-0000-4000-8000-000000000002/pending.jpg');
insert into public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status,batch_id) values
 ('d2300000-0000-4000-8000-000000000001','a2300000-0000-4000-8000-000000000001','b2300000-0000-4000-8000-000000000002','c2300000-0000-4000-8000-000000000001','a2300000-0000-4000-8000-000000000001/b2300000-0000-4000-8000-000000000002/pending.jpg','line','pending','e2300000-0000-4000-8000-000000000001');
insert into public.line_flow_drafts(id,organization_id,profile_id,line_user_id,flow_type,flow_status,current_step,draft_payload) values
 ('f2300000-0000-4000-8000-000000000001','a2300000-0000-4000-8000-000000000001','b2300000-0000-4000-8000-000000000002','UCI-active-purge-worker','purchase','collecting','attach_receipt',
 '{"kind":"expense","amount":100,"item":"CI materials","siteId":"c2300000-0000-4000-8000-000000000001","batchId":"e2300000-0000-4000-8000-000000000001","receiptPaths":["a2300000-0000-4000-8000-000000000001/b2300000-0000-4000-8000-000000000002/pending.jpg"]}'),
 ('f2300000-0000-4000-8000-000000000002','a2300000-0000-4000-8000-000000000001','b2300000-0000-4000-8000-000000000001','UCI-active-purge-manager','purchase','collecting','confirm',
 '{"kind":"expense","amount":200,"item":"CI other","siteId":"c2300000-0000-4000-8000-000000000002"}');
select set_config('request.jwt.claim.sub','b2300000-0000-4000-8000-000000000001',true);
do $active_test$
declare sid uuid:='c2300000-0000-4000-8000-000000000001'; p jsonb;
begin
 p:=public.get_site_purge_inventory(sid);
 if not public.claim_line_event_lease('UCI-active-purge-worker','a2300000-0000-4000-8000-000000000011') then raise exception 'CI event lease not acquired'; end if;
 begin perform private.purge_site_field_only_atomic(sid,'CI active target',p); raise exception 'live LINE event ignored';
 exception when lock_not_available then null; end;
 if not exists(select 1 from public.line_flow_drafts where id='f2300000-0000-4000-8000-000000000001') then raise exception 'live draft deleted'; end if;
 perform public.release_line_event_lease('UCI-active-purge-worker','a2300000-0000-4000-8000-000000000011');
 if p->'known_attachment_inventory'->>'eligible_active_drafts' is distinct from '1' then raise exception 'active draft missing'; end if;
 update public.line_flow_drafts set flow_status='processing' where id='f2300000-0000-4000-8000-000000000001';
 p:=public.get_site_purge_inventory(sid);
 begin perform private.purge_site_field_only_atomic(sid,'CI active target',p); raise exception 'processing draft deleted';
 exception when raise_exception then if sqlerrm not like '%尚未%' and sqlerrm not like '%待確認%' then raise; end if; end;
 update public.line_flow_drafts set flow_status='collecting' where id='f2300000-0000-4000-8000-000000000001';
 p:=public.get_site_purge_inventory(sid);
 if private.purge_site_field_only_atomic(sid,'CI active target',p) is distinct from sid then raise exception 'active draft purge failed'; end if;
 if exists(select 1 from public.line_flow_drafts where id='f2300000-0000-4000-8000-000000000001')
 or exists(select 1 from public.photo_uploads where id='d2300000-0000-4000-8000-000000000001')
 or not exists(select 1 from public.line_flow_drafts where id='f2300000-0000-4000-8000-000000000002')
 or (select count(*) from private.site_purge_media_cleanup where site_id=sid)<>1
 then raise exception 'active draft purge inconsistent'; end if;
 begin insert into public.line_flow_drafts(organization_id,profile_id,line_user_id,flow_type,flow_status,current_step,draft_payload)
 values(public.current_user_org_id(),'b2300000-0000-4000-8000-000000000002','UCI-active-purge-worker','purchase','collecting','confirm',jsonb_build_object('siteId',sid));
 raise exception 'stale draft recreated'; exception when insufficient_privilege then null; end;
end $active_test$;
rollback;

-- Legacy shared construction photo: preserve one exact surviving report site
-- and reject a multi-site visibility decision rather than guessing.
begin;
insert into public.organizations(id,name) values('a2310000-0000-4000-8000-000000000001','CI shared report');
insert into public.profiles(id,organization_id,name,role,access_template) values
 ('b2310000-0000-4000-8000-000000000001','a2310000-0000-4000-8000-000000000001','CI manager','boss','owner'),
 ('b2310000-0000-4000-8000-000000000002','a2310000-0000-4000-8000-000000000001','CI worker','employee','member');
insert into public.sites(id,organization_id,name) values
 ('c2310000-0000-4000-8000-000000000001','a2310000-0000-4000-8000-000000000001','CI shared target'),
 ('c2310000-0000-4000-8000-000000000002','a2310000-0000-4000-8000-000000000001','CI shared keep'),
 ('c2310000-0000-4000-8000-000000000003','a2310000-0000-4000-8000-000000000001','CI third site');
insert into storage.objects(bucket_id,name) values ('site-photos','a2310000-0000-4000-8000-000000000001/b2310000-0000-4000-8000-000000000002/photo.jpg');
insert into public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status) values
 ('d2310000-0000-4000-8000-000000000001','a2310000-0000-4000-8000-000000000001','b2310000-0000-4000-8000-000000000002','c2310000-0000-4000-8000-000000000001','a2310000-0000-4000-8000-000000000001/b2310000-0000-4000-8000-000000000002/photo.jpg','app','linked');
insert into public.construction_reports(id,organization_id,site_id,author_id,body,photo_upload_id) values
 ('e2310000-0000-4000-8000-000000000001','a2310000-0000-4000-8000-000000000001','c2310000-0000-4000-8000-000000000001','b2310000-0000-4000-8000-000000000002','CI target report','d2310000-0000-4000-8000-000000000001'),
 ('e2310000-0000-4000-8000-000000000002','a2310000-0000-4000-8000-000000000001','c2310000-0000-4000-8000-000000000002','b2310000-0000-4000-8000-000000000002','CI keep report','d2310000-0000-4000-8000-000000000001'),
 ('e2310000-0000-4000-8000-000000000003','a2310000-0000-4000-8000-000000000001','c2310000-0000-4000-8000-000000000003','b2310000-0000-4000-8000-000000000002','CI third report','d2310000-0000-4000-8000-000000000001');
select set_config('request.jwt.claim.sub','b2310000-0000-4000-8000-000000000001',true);
do $shared_report$
declare sid uuid:='c2310000-0000-4000-8000-000000000001'; p jsonb;
begin
 p:=public.get_site_purge_inventory(sid);
 begin perform private.purge_site_field_only_atomic(sid,'CI shared target',p); raise exception 'ambiguous photo re-anchor allowed';
 exception when raise_exception then if sqlerrm not like '%尚未支援%' then raise; end if; end;
 delete from public.construction_reports where id='e2310000-0000-4000-8000-000000000003';
 begin perform private.purge_site_field_only_atomic(sid,'CI shared target',p); raise exception 'stale report references accepted';
 exception when raise_exception then if sqlerrm not like '%重新預覽%' then raise; end if; end;
 p:=public.get_site_purge_inventory(sid);
 if private.purge_site_field_only_atomic(sid,'CI shared target',p) is distinct from sid then raise exception 'shared construction purge failed'; end if;
 if not exists(select 1 from public.photo_uploads where id='d2310000-0000-4000-8000-000000000001' and site_id='c2310000-0000-4000-8000-000000000002')
 or not exists(select 1 from public.construction_reports where id='e2310000-0000-4000-8000-000000000002' and photo_upload_id='d2310000-0000-4000-8000-000000000001')
 or not exists(select 1 from storage.objects where name='a2310000-0000-4000-8000-000000000001/b2310000-0000-4000-8000-000000000002/photo.jpg')
 or exists(select 1 from private.site_purge_media_cleanup where site_id=sid)
 then raise exception 'shared report photo lost'; end if;
end $shared_report$;
rollback;

-- Public full purge endpoint: actual authenticated role, not database owner.
begin;
insert into public.organizations(id,name) values
 ('a2320000-0000-4000-8000-000000000001','CI endpoint'),
 ('a2320000-0000-4000-8000-000000000002','CI other org');
insert into public.profiles(id,organization_id,name,role,access_template) values
 ('b2320000-0000-4000-8000-000000000001','a2320000-0000-4000-8000-000000000001','CI manager','boss','owner'),
 ('b2320000-0000-4000-8000-000000000002','a2320000-0000-4000-8000-000000000001','CI delegated manager','employee','owner'),
 ('b2320000-0000-4000-8000-000000000003','a2320000-0000-4000-8000-000000000001','CI worker','employee','member'),
 ('b2320000-0000-4000-8000-000000000004','a2320000-0000-4000-8000-000000000002','CI outside','boss','owner');
insert into public.sites(id,organization_id,name) values
 ('c2320000-0000-4000-8000-000000000001','a2320000-0000-4000-8000-000000000001','CI full purge'),
 ('c2320000-0000-4000-8000-000000000002','a2320000-0000-4000-8000-000000000001','CI delegate purge'),
 ('c2320000-0000-4000-8000-000000000003','a2320000-0000-4000-8000-000000000002','CI outside keep');
do $$ begin
 if has_function_privilege('anon','public.delete_site_permanently(uuid,text,jsonb)','execute')
 or has_function_privilege('service_role','public.delete_site_permanently(uuid,text,jsonb)','execute') then raise exception 'full purge grants leaked'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','b2320000-0000-4000-8000-000000000003',true);
do $$ begin
 begin perform public.delete_site_permanently('c2320000-0000-4000-8000-000000000001','CI full purge','{}'); raise exception 'worker full purge allowed'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b2320000-0000-4000-8000-000000000001',true);
do $endpoint$
declare sid uuid:='c2320000-0000-4000-8000-000000000001'; p jsonb; result jsonb;
begin
 p:=public.get_site_purge_inventory(sid);
 begin perform public.delete_site_permanently(sid,'wrong',p); raise exception 'wrong name allowed'; exception when raise_exception then if sqlerrm not like '%名稱確認不符%' then raise; end if; end;
 begin perform public.delete_site_permanently(sid,'CI full purge',p||'{"field_scope_fingerprint":"forged"}'); raise exception 'forged preview allowed'; exception when raise_exception then if sqlerrm not like '%重新預覽%' then raise; end if; end;
 begin perform public.delete_site_permanently('c2320000-0000-4000-8000-000000000003','CI outside keep',p||'{"site_id":"c2320000-0000-4000-8000-000000000003"}'); raise exception 'cross-org full purge allowed'; exception when insufficient_privilege then null; end;
 result:=public.delete_site_permanently(sid,'CI full purge',p);
 if result->>'site_id' is distinct from sid::text or result->>'storage_pending' is distinct from '0' then raise exception 'incorrect endpoint result'; end if;
 begin perform public.delete_site_permanently(sid,'CI full purge',p); raise exception 'duplicate full purge accepted'; exception when insufficient_privilege then null; end;
end $endpoint$;
select set_config('request.jwt.claim.sub','b2320000-0000-4000-8000-000000000002',true);
do $$ declare sid uuid:='c2320000-0000-4000-8000-000000000002'; begin
 if public.delete_site_permanently(sid,'CI delegate purge',public.get_site_purge_inventory(sid))->>'site_id' is distinct from sid::text then raise exception 'delegated manager full purge rejected'; end if;
end $$;
reset role;
do $$ begin
 if not exists(select 1 from public.sites where id='c2320000-0000-4000-8000-000000000003')
 or exists(select 1 from public.sites where id in ('c2320000-0000-4000-8000-000000000001','c2320000-0000-4000-8000-000000000002'))
 then raise exception 'public endpoint deletion scope wrong'; end if;
end $$;
rollback;

-- Active temporary-location regression after ERP retirement.
begin;
insert into public.organizations(id,name) values('a2330000-0000-4000-8000-000000000001','CI location purge');
insert into public.profiles(id,organization_id,name,role,access_template) values
 ('b2330000-0000-4000-8000-000000000001','a2330000-0000-4000-8000-000000000001','CI manager','boss','owner');
select set_config('request.jwt.claim.sub','b2330000-0000-4000-8000-000000000001',true);
insert into public.sites(id,organization_id,name) values
 ('c2330000-0000-4000-8000-000000000001',public.current_user_org_id(),'CI historical target'),
 ('c2330000-0000-4000-8000-000000000002',public.current_user_org_id(),'CI historical keep');
insert into public.temporary_locations(id,organization_id,name,normalized_name,is_active,merged_into_site_id,created_by) values
 ('c2340000-0000-4000-8000-000000000001',public.current_user_org_id(),'CI merged target','ci merged target',false,'c2330000-0000-4000-8000-000000000001',auth.uid()),
 ('c2340000-0000-4000-8000-000000000002',public.current_user_org_id(),'CI merged keep','ci merged keep',false,'c2330000-0000-4000-8000-000000000002',auth.uid());
insert into public.temporary_locations(id,organization_id,name,normalized_name,is_active,created_by) values
 ('c2340000-0000-4000-8000-000000000003',public.current_user_org_id(),'CI shared alias','ci shared alias',true,auth.uid());
insert into public.expense_reports(id,organization_id,item,amount,status,reported_by,reported_by_name,temporary_location_id) values
 ('e2360000-0000-4000-8000-000000000001',public.current_user_org_id(),'CI surviving alias expense',123,'pending_review',auth.uid(),'CI manager','c2340000-0000-4000-8000-000000000003');
update public.temporary_locations set merged_into_site_id='c2330000-0000-4000-8000-000000000001',is_active=false where id='c2340000-0000-4000-8000-000000000003';

do $$ declare sid uuid:='c2330000-0000-4000-8000-000000000001'; begin
 if public.delete_site_permanently(sid,'CI historical target',public.get_site_purge_inventory(sid))->>'site_id' is distinct from sid::text then raise exception 'location purge failed'; end if;
 if exists(select 1 from public.temporary_locations where id='c2340000-0000-4000-8000-000000000001')
 or not exists(select 1 from public.temporary_locations where id='c2340000-0000-4000-8000-000000000002')
 or not exists(select 1 from public.temporary_locations where id='c2340000-0000-4000-8000-000000000003' and merged_into_site_id is null and not is_active)
 or not exists(select 1 from public.expense_reports where id='e2360000-0000-4000-8000-000000000001' and amount=123 and temporary_location_id='c2340000-0000-4000-8000-000000000003' and site_id is null)
 then raise exception 'active location scope inconsistent'; end if;
end $$;
rollback;

-- Independent temporary-location purge: real settlement, attachment catalog,
-- explicit manager confirmation, unrelated and shared evidence retained.
begin;
insert into public.organizations(id,name) values
 ('a2400000-0000-4000-8000-000000000001','CI temp purge'),
 ('a2400000-0000-4000-8000-000000000002','CI temp outside');
insert into public.profiles(id,organization_id,name,role,access_template) values
 ('b2400000-0000-4000-8000-000000000001','a2400000-0000-4000-8000-000000000001','CI manager','boss','owner'),
 ('b2400000-0000-4000-8000-000000000002','a2400000-0000-4000-8000-000000000001','CI worker','employee','member'),
 ('b2400000-0000-4000-8000-000000000003','a2400000-0000-4000-8000-000000000002','CI outside','boss','owner');
select set_config('request.jwt.claim.sub','b2400000-0000-4000-8000-000000000001',true);
insert into public.temporary_locations(id,organization_id,name,normalized_name,is_active,created_by) values
 ('c2400000-0000-4000-8000-000000000001',public.current_user_org_id(),'CI temp target','ci temp target',true,auth.uid()),
 ('c2400000-0000-4000-8000-000000000002',public.current_user_org_id(),'CI temp keep','ci temp keep',true,auth.uid());
insert into public.photo_uploads(id,organization_id,uploaded_by,storage_path,source,status) values
 ('d2400000-0000-4000-8000-000000000001',public.current_user_org_id(),'b2400000-0000-4000-8000-000000000002','a2400000-0000-4000-8000-000000000001/b2400000-0000-4000-8000-000000000002/receipt-exclusive.jpg','app-receipt','linked'),
 ('d2400000-0000-4000-8000-000000000002',public.current_user_org_id(),'b2400000-0000-4000-8000-000000000002','a2400000-0000-4000-8000-000000000001/b2400000-0000-4000-8000-000000000002/receipt-shared.jpg','app-receipt','linked');
insert into storage.objects(bucket_id,name) values
 ('site-photos','a2400000-0000-4000-8000-000000000001/b2400000-0000-4000-8000-000000000002/receipt-exclusive.jpg'),
 ('site-photos','a2400000-0000-4000-8000-000000000001/b2400000-0000-4000-8000-000000000002/receipt-shared.jpg');
insert into public.expense_reports(id,organization_id,temporary_location_id,item,amount,status,reported_by,reported_by_name,receipt_photo_path) values
 ('e2400000-0000-4000-8000-000000000001',public.current_user_org_id(),'c2400000-0000-4000-8000-000000000001','CI own expense',100,'pending_review','b2400000-0000-4000-8000-000000000002','CI worker','a2400000-0000-4000-8000-000000000001/b2400000-0000-4000-8000-000000000002/receipt-exclusive.jpg'),
 ('e2400000-0000-4000-8000-000000000002',public.current_user_org_id(),'c2400000-0000-4000-8000-000000000002','CI other expense',200,'pending_review','b2400000-0000-4000-8000-000000000002','CI worker','a2400000-0000-4000-8000-000000000001/b2400000-0000-4000-8000-000000000002/receipt-shared.jpg');
insert into public.cash_receipt_reports(id,organization_id,temporary_location_id,amount,status,reported_by,reported_by_name,proof_photo_path) values
 ('e2400000-0000-4000-8000-000000000003',public.current_user_org_id(),'c2400000-0000-4000-8000-000000000001',300,'pending_confirm','b2400000-0000-4000-8000-000000000002','CI worker','a2400000-0000-4000-8000-000000000001/b2400000-0000-4000-8000-000000000002/receipt-shared.jpg');
insert into public.employee_advances(id,organization_id,employee_id,employee_name,temporary_location_id,item,amount,status) values
 ('e2400000-0000-4000-8000-000000000004',public.current_user_org_id(),'b2400000-0000-4000-8000-000000000002','CI worker','c2400000-0000-4000-8000-000000000001','CI advance',123,'open');
select public.settle_employee_advances_atomic(array['e2400000-0000-4000-8000-000000000004'::uuid]);
set local role authenticated;
select set_config('request.jwt.claim.sub','b2400000-0000-4000-8000-000000000002',true);
do $$ begin
 begin perform public.get_temporary_location_delete_preview('c2400000-0000-4000-8000-000000000001'); raise exception 'worker preview allowed'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b2400000-0000-4000-8000-000000000003',true);
do $$ begin
 begin perform public.delete_temporary_location_confirmed('c2400000-0000-4000-8000-000000000001','{}'); raise exception 'cross-org deletion allowed'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b2400000-0000-4000-8000-000000000001',true);
do $$ declare tid uuid:='c2400000-0000-4000-8000-000000000001'; p jsonb; result jsonb; begin
 p:=public.get_temporary_location_delete_preview(tid);
 if p->>'expenseCount' is distinct from '2' or p->>'receiptCount' is distinct from '1'
 or p->>'advanceCount' is distinct from '1' or p->>'attachmentCount' is distinct from '2' then raise exception 'temp preview counts wrong: %',p; end if;
 begin perform public.delete_temporary_location_confirmed(tid,p||'{"revision":"stale"}'); raise exception 'stale preview accepted'; exception when raise_exception then if sqlerrm not like '%重新確認%' then raise; end if; end;
 result:=public.delete_temporary_location_confirmed(tid,p);
 if result->>'storage_pending' is distinct from '1' then raise exception 'exclusive cleanup count wrong: %',result; end if;
 if exists(select 1 from public.temporary_locations where id=tid)
 or exists(select 1 from public.expense_reports where temporary_location_id=tid)
 or exists(select 1 from public.cash_receipt_reports where temporary_location_id=tid)
 or exists(select 1 from public.employee_advances where temporary_location_id=tid)
 or not exists(select 1 from public.expense_reports where id='e2400000-0000-4000-8000-000000000002')
 then raise exception 'temp purge scope incorrect'; end if;
 if not public.site_purge_cleanup_allowed('a2400000-0000-4000-8000-000000000001/b2400000-0000-4000-8000-000000000002/receipt-exclusive.jpg')
 or public.site_purge_cleanup_allowed('a2400000-0000-4000-8000-000000000001/b2400000-0000-4000-8000-000000000002/receipt-shared.jpg') then raise exception 'attachment cleanup authorization incorrect'; end if;
 begin perform public.delete_temporary_location_confirmed(tid,p); raise exception 'duplicate deletion allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
 if exists(select 1 from public.photo_uploads where id='d2400000-0000-4000-8000-000000000001')
 or not exists(select 1 from public.photo_uploads where id='d2400000-0000-4000-8000-000000000002')
 or not exists(select 1 from storage.objects where bucket_id='site-photos' and name='a2400000-0000-4000-8000-000000000001/b2400000-0000-4000-8000-000000000002/receipt-exclusive.jpg')
 or not exists(select 1 from public.audit_logs where action='temporary_location.delete' and target_id='c2400000-0000-4000-8000-000000000001')
 then raise exception 'metadata/storage/audit mismatch'; end if;
end $$;
rollback;


-- Independent field finance deletion with actual settlement and shared attachments.
begin;
insert into public.organizations(id,name) values
 ('a2410000-0000-4000-8000-000000000001','CI temp purge'),
 ('a2410000-0000-4000-8000-000000000002','CI temp outside');
insert into public.profiles(id,organization_id,name,role,access_template) values
 ('b2410000-0000-4000-8000-000000000001','a2410000-0000-4000-8000-000000000001','CI manager','boss','owner'),
 ('b2410000-0000-4000-8000-000000000002','a2410000-0000-4000-8000-000000000001','CI worker','employee','member'),
 ('b2410000-0000-4000-8000-000000000003','a2410000-0000-4000-8000-000000000002','CI outside','boss','owner');
select set_config('request.jwt.claim.sub','b2410000-0000-4000-8000-000000000001',true);
insert into public.temporary_locations(id,organization_id,name,normalized_name,is_active,created_by) values
 ('c2410000-0000-4000-8000-000000000001',public.current_user_org_id(),'CI temp target','ci temp target',true,auth.uid()),
 ('c2410000-0000-4000-8000-000000000002',public.current_user_org_id(),'CI temp keep','ci temp keep',true,auth.uid());
insert into public.photo_uploads(id,organization_id,uploaded_by,storage_path,source,status) values
 ('d2410000-0000-4000-8000-000000000001',public.current_user_org_id(),'b2410000-0000-4000-8000-000000000002','a2410000-0000-4000-8000-000000000001/b2410000-0000-4000-8000-000000000002/receipt-exclusive.jpg','app-receipt','linked'),
 ('d2410000-0000-4000-8000-000000000002',public.current_user_org_id(),'b2410000-0000-4000-8000-000000000002','a2410000-0000-4000-8000-000000000001/b2410000-0000-4000-8000-000000000002/receipt-shared.jpg','app-receipt','linked');
insert into storage.objects(bucket_id,name) values
 ('site-photos','a2410000-0000-4000-8000-000000000001/b2410000-0000-4000-8000-000000000002/receipt-exclusive.jpg'),
 ('site-photos','a2410000-0000-4000-8000-000000000001/b2410000-0000-4000-8000-000000000002/receipt-shared.jpg');
insert into public.expense_reports(id,organization_id,temporary_location_id,item,amount,status,reported_by,reported_by_name,receipt_photo_path) values
 ('e2410000-0000-4000-8000-000000000001',public.current_user_org_id(),'c2410000-0000-4000-8000-000000000001','CI own expense',100,'pending_review','b2410000-0000-4000-8000-000000000002','CI worker','a2410000-0000-4000-8000-000000000001/b2410000-0000-4000-8000-000000000002/receipt-exclusive.jpg'),
 ('e2410000-0000-4000-8000-000000000002',public.current_user_org_id(),'c2410000-0000-4000-8000-000000000002','CI other expense',200,'pending_review','b2410000-0000-4000-8000-000000000002','CI worker','a2410000-0000-4000-8000-000000000001/b2410000-0000-4000-8000-000000000002/receipt-shared.jpg');
insert into public.cash_receipt_reports(id,organization_id,temporary_location_id,amount,status,reported_by,reported_by_name,proof_photo_path) values
 ('e2410000-0000-4000-8000-000000000003',public.current_user_org_id(),'c2410000-0000-4000-8000-000000000001',300,'pending_confirm','b2410000-0000-4000-8000-000000000002','CI worker','a2410000-0000-4000-8000-000000000001/b2410000-0000-4000-8000-000000000002/receipt-shared.jpg');
insert into public.employee_advances(id,organization_id,employee_id,employee_name,temporary_location_id,item,amount,status) values
 ('e2410000-0000-4000-8000-000000000004',public.current_user_org_id(),'b2410000-0000-4000-8000-000000000002','CI worker','c2410000-0000-4000-8000-000000000001','CI advance',123,'open');
select public.settle_employee_advances_atomic(array['e2410000-0000-4000-8000-000000000004'::uuid]);

set local role authenticated;
select set_config('request.jwt.claim.sub','b2410000-0000-4000-8000-000000000001',true);
do $finance_delete$
declare expense_id uuid:='e2410000-0000-4000-8000-000000000001'; receipt_id uuid:='e2410000-0000-4000-8000-000000000003'; advance_id uuid:='e2410000-0000-4000-8000-000000000004'; linked_id uuid; p jsonb; result jsonb;
begin
 select expense_report_id into strict linked_id from public.employee_advances where id=advance_id;
 if linked_id is null then raise exception 'settlement fixture missing'; end if;
 p:=public.get_field_finance_delete_preview('expense',expense_id);
 if p->>'attachmentCount' is distinct from '1' then raise exception 'exclusive attachment preview wrong: %',p; end if;
 perform set_config('request.jwt.claim.sub','b2410000-0000-4000-8000-000000000002',true);
 begin perform public.delete_field_finance_confirmed('expense',expense_id,p); raise exception 'worker deletion accepted'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b2410000-0000-4000-8000-000000000003',true);
 begin perform public.get_field_finance_delete_preview('expense',expense_id); raise exception 'cross organization preview accepted'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b2410000-0000-4000-8000-000000000001',true);
 begin perform public.delete_field_finance_confirmed('expense',expense_id,p||'{"revision":"stale"}'); raise exception 'stale finance preview accepted'; exception when raise_exception then if sqlerrm not like '%重新確認%' then raise; end if; end;
 result:=public.delete_field_finance_confirmed('expense',expense_id,p);
 if result->>'storage_pending' is distinct from '1' then raise exception 'exclusive cleanup missing'; end if;
 begin perform public.delete_field_finance_confirmed('expense',expense_id,p); raise exception 'duplicate deletion accepted'; exception when insufficient_privilege then null; end;
 p:=public.get_field_finance_delete_preview('receipt',receipt_id);
 if p->>'sharedAttachmentCount' is distinct from '1' then raise exception 'shared attachment not detected: %',p; end if;
 result:=public.delete_field_finance_confirmed('receipt',receipt_id,p);
 if result->>'storage_pending' is distinct from '0' then raise exception 'shared attachment scheduled for deletion'; end if;
 p:=public.get_field_finance_delete_preview('advance',advance_id);
 if not (p->'expenseIds' @> jsonb_build_array(linked_id)) then raise exception 'settlement expense missing from preview'; end if;
 perform public.delete_field_finance_confirmed('advance',advance_id,p);
 if exists(select 1 from public.expense_reports where id in (expense_id,linked_id))
 or exists(select 1 from public.cash_receipt_reports where id=receipt_id)
 or exists(select 1 from public.employee_advances where id=advance_id)
 or not exists(select 1 from public.expense_reports where id='e2410000-0000-4000-8000-000000000002')
 or (select count(*) from public.temporary_locations where organization_id=public.current_user_org_id())<>2
 then raise exception 'finance deletion scope incorrect'; end if;
 if not public.site_purge_cleanup_allowed('a2410000-0000-4000-8000-000000000001/b2410000-0000-4000-8000-000000000002/receipt-exclusive.jpg')
 or public.site_purge_cleanup_allowed('a2410000-0000-4000-8000-000000000001/b2410000-0000-4000-8000-000000000002/receipt-shared.jpg') then raise exception 'cleanup scope incorrect'; end if;
end $finance_delete$;
reset role;
do $$ begin
 if exists(select 1 from public.photo_uploads where id='d2410000-0000-4000-8000-000000000001')
 or not exists(select 1 from public.photo_uploads where id='d2410000-0000-4000-8000-000000000002')
 or (select count(*) from public.audit_logs where organization_id='a2410000-0000-4000-8000-000000000001' and action in ('field_finance.expense.delete','field_finance.advance.delete','field_finance.receipt.delete'))<>3
 then raise exception 'field finance media or audit mismatch'; end if;
end $$;
rollback;
