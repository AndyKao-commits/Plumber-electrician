begin;
insert into public.organizations(id,name) values('a1930000-0000-4000-8000-000000000001','CI billing A'),('a1930000-0000-4000-8000-000000000002','CI billing B');
insert into public.profiles(id,organization_id,name,role,access_template,account_status) values
('b1930000-0000-4000-8000-000000000001','a1930000-0000-4000-8000-000000000001','CI boss','boss','owner','active'),
('b1930000-0000-4000-8000-000000000002','a1930000-0000-4000-8000-000000000001','CI worker','employee','member','active'),
('b1930000-0000-4000-8000-000000000003','a1930000-0000-4000-8000-000000000001','CI delegate','employee','owner','active'),
('b1930000-0000-4000-8000-000000000004','a1930000-0000-4000-8000-000000000002','CI outsider','boss','owner','active'),
('b1930000-0000-4000-8000-000000000005','a1930000-0000-4000-8000-000000000001','CI disabled','boss','owner','disabled');
select set_config('request.jwt.claim.sub','b1930000-0000-4000-8000-000000000001',true);
insert into public.sites(id,organization_id,name) values('c1930000-0000-4000-8000-000000000001',public.current_user_org_id(),'CI site');
insert into public.quotations(id,organization_id,project_id,title,tax_mode,workflow_status,quote_number,created_by) values('d1930000-0000-4000-8000-000000000001',public.current_user_org_id(),'c1930000-0000-4000-8000-000000000001','CI quote','zero','accepted','CI-BILLING-LIFE',auth.uid());
insert into public.billing_milestones(id,organization_id,quotation_id,code,title,planned_amount,status,created_by)
select ('e1930000-0000-4000-8000-00000000000'||i)::uuid,public.current_user_org_id(),'d1930000-0000-4000-8000-000000000001','CI-'||i,'CI milestone',100,case when i=1 then 'planned' else 'billed' end,auth.uid() from generate_series(1,4) i;
insert into public.billing_documents(id,organization_id,quotation_id,milestone_id,document_number,title,status,tax_mode,amount_before_tax,amount_after_tax,snapshot,created_by)
select ('f1930000-0000-4000-8000-00000000000'||i)::uuid,public.current_user_org_id(),'d1930000-0000-4000-8000-000000000001',('e1930000-0000-4000-8000-00000000000'||i)::uuid,'CI-DOC-'||i,'CI document',case when i=1 then 'draft' else 'issued' end,'zero',100,100,'{"original":100}'::jsonb,auth.uid() from generate_series(1,4) i;
insert into public.billing_document_items(organization_id,billing_document_id,line_no,description,amount) values(public.current_user_org_id(),'f1930000-0000-4000-8000-000000000001',1,'CI draft item',100);
insert into public.customer_payments(id,organization_id,quotation_id,payment_number,amount,method,status,created_by) values('a1940000-0000-4000-8000-000000000001',public.current_user_org_id(),'d1930000-0000-4000-8000-000000000001','CI-PAY',100,'cash','confirmed',auth.uid());
insert into public.payment_allocations(organization_id,payment_id,billing_document_id,amount,created_by) values(public.current_user_org_id(),'a1940000-0000-4000-8000-000000000001','f1930000-0000-4000-8000-000000000003',50,auth.uid());
insert into public.customer_advances(id,organization_id,quotation_id,advance_number,amount,remaining_amount,created_by) values('a1940000-0000-4000-8000-000000000002',public.current_user_org_id(),'d1930000-0000-4000-8000-000000000001','CI-ADV',100,100,auth.uid());
insert into public.advance_applications(organization_id,advance_id,billing_document_id,amount,created_by) values(public.current_user_org_id(),'a1940000-0000-4000-8000-000000000002','f1930000-0000-4000-8000-000000000004',50,auth.uid());
set local role authenticated;
do $test$
declare q uuid:='d1930000-0000-4000-8000-000000000001'; m uuid:='e1930000-0000-4000-8000-000000000001'; d uuid:='f1930000-0000-4000-8000-000000000001'; i int; n int;
begin
 for i in 2..5 loop
  if i=3 then continue; end if;
  perform set_config('request.jwt.claim.sub','b1930000-0000-4000-8000-00000000000'||i,true);
  begin
   perform public.manage_billing_record(q,d,'delete_draft');
   raise exception 'unexpected success';
  exception when others then if sqlerrm='unexpected success' then raise; end if; end;
 end loop;
 perform set_config('request.jwt.claim.sub','b1930000-0000-4000-8000-000000000002',true);
 update public.billing_milestones set title='bypass' where id=m;
 get diagnostics n=row_count;
 if n<>0 then raise exception 'worker direct update allowed'; end if;
 perform set_config('request.jwt.claim.sub','b1930000-0000-4000-8000-000000000003',true);
 begin perform public.manage_billing_record(q,m,'cancel_milestone'); raise exception 'unexpected success';
 exception when others then if sqlerrm not like '%關聯請款文件%' then raise; end if; end;
 perform public.manage_billing_record(q,d,'delete_draft');
 if exists(select 1 from public.billing_documents where id=d) or exists(select 1 from public.billing_document_items where billing_document_id=d) then raise exception 'draft not atomically deleted'; end if;
 perform public.manage_billing_record(q,m,'edit_milestone','new milestone',200);
 perform public.manage_billing_record(q,m,'cancel_milestone');
 if not exists(select 1 from public.billing_milestones where id=m and status='cancelled' and planned_amount=200) then raise exception 'milestone lost'; end if;
 perform public.manage_billing_record(q,'f1930000-0000-4000-8000-000000000002','void_document');
 if not exists(select 1 from public.billing_documents where id='f1930000-0000-4000-8000-000000000002' and status='void' and snapshot='{"original":100}'::jsonb and amount_after_tax=100 and voided_by=auth.uid()) then raise exception 'void snapshot or metadata lost'; end if;
 for i in 3..4 loop
  begin perform public.manage_billing_record(q,('f1930000-0000-4000-8000-00000000000'||i)::uuid,'void_document'); raise exception 'unexpected success';
  exception when others then if sqlerrm not like '%關聯%' then raise; end if; end;
 end loop;
 if (select count(*) from public.billing_documents where quotation_id=q and status='issued')<>2 then raise exception 'dependent documents changed'; end if;
 begin delete from public.billing_milestones where id=m; raise exception 'unexpected success'; exception when insufficient_privilege then null; end;
end $test$;
reset role;
do $test$ begin
 if has_function_privilege('anon','public.manage_billing_record(uuid,uuid,text,text,numeric)','execute') then raise exception 'anonymous RPC allowed'; end if;
end $test$;

-- Linked field receipt and accounting representation are a single cash event.
select set_config('request.jwt.claim.sub','b1930000-0000-4000-8000-000000000001',true);
insert into public.cash_receipt_reports(id,organization_id,site_id,quotation_id,amount,status,reported_by,reported_by_name)
values('a1950000-0000-4000-8000-000000000001',public.current_user_org_id(),'c1930000-0000-4000-8000-000000000001','d1930000-0000-4000-8000-000000000001',200,'confirmed',auth.uid(),'CI boss');
set local role authenticated;
do $linked_delete$
declare rid uuid:='a1950000-0000-4000-8000-000000000001'; pid uuid; doc uuid:='f1930000-0000-4000-8000-000000000003'; qid uuid:='d1930000-0000-4000-8000-000000000001'; p jsonb; original_doc jsonb; original_quote jsonb;
begin
 pid:=(public.link_receipt_payment(rid,null,'cash')).payment_id;
 insert into public.payment_allocations(organization_id,payment_id,billing_document_id,amount,created_by)
 values(public.current_user_org_id(),pid,doc,50,auth.uid());
 select to_jsonb(d) into original_doc from public.billing_documents d where id=doc;
 select to_jsonb(q) into original_quote from public.quotations q where id=qid;
 p:=public.get_field_finance_delete_preview('receipt',rid);
 if not (p->'paymentIds' @> jsonb_build_array(pid)) or p->>'allocationCount' is distinct from '1' or p->>'refundCount' is distinct from '0' then raise exception 'linked payment preview wrong: %',p; end if;
 perform set_config('request.jwt.claim.sub','b1930000-0000-4000-8000-000000000002',true);
 begin perform public.delete_field_finance_confirmed('receipt',rid,p); raise exception 'worker deleted linked payment'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b1930000-0000-4000-8000-000000000001',true);
 begin perform public.delete_field_finance_confirmed('receipt',rid,p||'{"allocationCount":0}'); raise exception 'altered preview accepted'; exception when raise_exception then if sqlerrm not like '%重新確認%' then raise; end if; end;
 perform public.delete_field_finance_confirmed('receipt',rid,p);
 if exists(select 1 from public.cash_receipt_reports where id=rid)
 or exists(select 1 from public.customer_payments where id=pid)
 or exists(select 1 from public.receipt_payment_links where receipt_id=rid)
 or exists(select 1 from public.payment_allocations where payment_id=pid)
 or (select to_jsonb(d) from public.billing_documents d where id=doc) is distinct from original_doc
 or (select to_jsonb(q) from public.quotations q where id=qid) is distinct from original_quote
 or not exists(select 1 from public.customer_payments where id='a1940000-0000-4000-8000-000000000001' and amount=100)
 or not exists(select 1 from public.payment_allocations where payment_id='a1940000-0000-4000-8000-000000000001' and amount=50)
 then raise exception 'linked payment deletion scope incorrect'; end if;
end $linked_delete$;
reset role;
rollback;
