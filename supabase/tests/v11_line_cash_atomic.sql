begin;
insert into public.organizations(id,name) values('a2000000-0000-4000-8000-000000000001','CI LINE cash'),('a2000000-0000-4000-8000-000000000002','CI other');
insert into public.profiles(id,organization_id,name,role,access_template,line_user_id) values
('b2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','CI owner','boss','owner','UCI-owner'),
('b2000000-0000-4000-8000-000000000002','a2000000-0000-4000-8000-000000000001','CI staff','employee','member','UCI-staff'),
('b2000000-0000-4000-8000-000000000003','a2000000-0000-4000-8000-000000000001','CI delegate','employee','owner','UCI-delegate'),
('b2000000-0000-4000-8000-000000000004','a2000000-0000-4000-8000-000000000002','CI outside','employee','member','UCI-outside');
insert into public.sites(id,organization_id,name) values('c2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','CI site');
insert into public.org_spend_settings(organization_id,report_review_threshold_ntd) values('a2000000-0000-4000-8000-000000000001',100);
insert into storage.objects(bucket_id,name) values
('site-photos','a2000000-0000-4000-8000-000000000001/b2000000-0000-4000-8000-000000000002/primary.jpg'),
('site-photos','a2000000-0000-4000-8000-000000000001/b2000000-0000-4000-8000-000000000002/second.jpg');
insert into public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status,batch_id) values
('e2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','c2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001/b2000000-0000-4000-8000-000000000002/primary.jpg','line','pending','f2000000-0000-4000-8000-000000000001'),
('e2000000-0000-4000-8000-000000000002','a2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','c2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001/b2000000-0000-4000-8000-000000000002/second.jpg','line','pending','f2000000-0000-4000-8000-000000000001');
insert into public.line_flow_drafts(id,organization_id,profile_id,line_user_id,flow_type,flow_status,current_step,draft_payload)
values('d2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','UCI-staff','purchase','collecting','confirm',
'{"kind":"expense","amount":100,"item":"CI materials","siteId":"c2000000-0000-4000-8000-000000000001","batchId":"f2000000-0000-4000-8000-000000000001","receiptPaths":["a2000000-0000-4000-8000-000000000001/b2000000-0000-4000-8000-000000000002/primary.jpg","a2000000-0000-4000-8000-000000000001/b2000000-0000-4000-8000-000000000002/second.jpg"]}');
do $$ begin
 if has_function_privilege('authenticated','public.submit_line_cash_atomic(uuid,uuid,uuid,text)','execute') or has_function_privilege('anon','public.submit_line_cash_atomic(uuid,uuid,uuid,text)','execute') then raise exception 'LINE cash RPC exposed'; end if;
end $$;
set local role service_role;
do $cash$
declare r jsonb; r2 jsonb;
begin
 begin perform public.submit_line_cash_atomic('d2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000002','b2000000-0000-4000-8000-000000000004','UCI-outside'); raise exception 'cross-org submission allowed'; exception when insufficient_privilege then null; end;
 r:=public.submit_line_cash_atomic('d2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','UCI-staff');
 r2:=public.submit_line_cash_atomic('d2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','UCI-staff');
 if r is distinct from r2 or r->>'status' is distinct from 'pending_review' then raise exception 'idempotency or threshold failed'; end if;
 if jsonb_array_length(public.prepare_line_draft_media_delete('a2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','f2000000-0000-4000-8000-000000000001'))<>0 then raise exception 'submitted batch deletable'; end if;
end $cash$;
reset role;
do $$ begin
 if (select count(*) from public.expense_reports where organization_id='a2000000-0000-4000-8000-000000000001')<>1 then raise exception 'duplicated expense'; end if;
 if (select count(*) from public.notices where organization_id='a2000000-0000-4000-8000-000000000001')<>2 then raise exception 'duplicated or missing approver notices'; end if;
 if (select count(*) from public.audit_logs where organization_id='a2000000-0000-4000-8000-000000000001' and action='expense.create')<>1 then raise exception 'duplicated or missing audit'; end if;
 if not public.photo_path_is_finance('a2000000-0000-4000-8000-000000000001/b2000000-0000-4000-8000-000000000002/second.jpg') then raise exception 'secondary receipt not protected'; end if;
 if not exists(select 1 from public.line_flow_drafts where id='d2000000-0000-4000-8000-000000000001' and flow_status='completed' and draft_payload='{}' and cash_submission_result is not null) then raise exception 'draft not finalized'; end if;
end $$;
insert into public.line_flow_drafts(id,organization_id,profile_id,line_user_id,flow_type,flow_status,current_step,draft_payload)
values('d2000000-0000-4000-8000-000000000002','a2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','UCI-staff','purchase','collecting','confirm','{"kind":"receipt","amount":250,"misc":true}');
-- Force a failure after the receipt insert, but before draft completion.
create function pg_temp.fail_line_cash_audit() returns trigger language plpgsql as $f$ begin
 if new.action='receipt.create' and new.organization_id='a2000000-0000-4000-8000-000000000001' then raise exception 'CI late audit failure' using errcode='23514'; end if;
 return new;
end $f$;
create trigger ci_fail_line_cash_audit before insert on public.audit_logs for each row execute function pg_temp.fail_line_cash_audit();
set local role service_role;
do $$ begin
 begin perform public.submit_line_cash_atomic('d2000000-0000-4000-8000-000000000002','a2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','UCI-staff'); raise exception 'late audit failure ignored'; exception when check_violation then null; end;
end $$;
reset role;
do $$ begin
 if exists(select 1 from public.cash_receipt_reports where organization_id='a2000000-0000-4000-8000-000000000001') then raise exception 'receipt rollback failed'; end if;
 if not exists(select 1 from public.line_flow_drafts where id='d2000000-0000-4000-8000-000000000002' and flow_status='collecting' and cash_submission_result is null) then raise exception 'draft rollback failed'; end if;
end $$;
drop trigger ci_fail_line_cash_audit on public.audit_logs;
set local role service_role;
do $$ declare r jsonb; begin
 r:=public.submit_line_cash_atomic('d2000000-0000-4000-8000-000000000002','a2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','UCI-staff');
 if r->>'status' is distinct from 'pending_confirm' then raise exception 'receipt state changed'; end if;
end $$;
reset role;
insert into public.line_flow_drafts(id,organization_id,profile_id,line_user_id,flow_type,flow_status,current_step,draft_payload,cash_atomic_ready)
values('d2000000-0000-4000-8000-000000000003','a2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','UCI-staff','purchase','collecting','confirm','{"kind":"expense","amount":10,"item":"CI legacy","misc":true}',false);
set local role service_role;
do $$ begin
 begin perform public.submit_line_cash_atomic('d2000000-0000-4000-8000-000000000003','a2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','UCI-staff'); raise exception 'legacy draft submitted'; exception when raise_exception then if sqlerrm not like '%舊版記帳草稿%' then raise; end if; end;
end $$;
reset role;
rollback;
