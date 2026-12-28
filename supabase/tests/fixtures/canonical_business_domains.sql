-- Included in canonical_workspace_session_candidate.sql, the caller is
-- authenticated as canonical A in the B-worker session. Same transaction.
-- Real RLS, RPC and audit triggers, no synthetic grants.
DO $worker$
DECLARE b uuid:='ac720000-0000-4000-8000-000000000002';
 a uuid:='ac720000-0000-4000-8000-000000000001';
 worker uuid:=current_setting('ci.canonical_b_profile')::uuid;
 root uuid:='bc720000-0000-4000-8000-000000000001';
 site uuid:='cc720000-0000-4000-8000-000000000002';
 n uuid;
BEGIN
 INSERT INTO public.expense_reports(id,organization_id,item,amount,status,reported_by,reported_by_name)
 VALUES('f1720000-0000-4000-8000-000000000001',b,'CI B expense',50,'pending_review',worker,'CI B worker');
 INSERT INTO public.cash_receipt_reports(id,organization_id,site_id,amount,status,reported_by,reported_by_name)
 VALUES('f1720000-0000-4000-8000-000000000002',b,site,75,'pending_confirm',worker,'CI B worker');
 INSERT INTO public.employee_advances(id,organization_id,employee_id,employee_name,item,amount,status)
 VALUES('f1720000-0000-4000-8000-000000000003',b,worker,'CI B worker','CI B advance',25,'open');
 IF NOT EXISTS(SELECT 1 FROM public.expense_reports WHERE reported_by=worker AND organization_id=b)
 OR NOT EXISTS(SELECT 1 FROM public.cash_receipt_reports WHERE reported_by=worker AND organization_id=b)
 OR NOT EXISTS(SELECT 1 FROM public.employee_advances WHERE employee_id=worker AND organization_id=b)
 THEN RAISE EXCEPTION 'B worker cannot read own finance'; END IF;
 BEGIN
  INSERT INTO public.expense_reports(organization_id,item,amount,status,reported_by,reported_by_name)
  VALUES(b,'CI forged root expense',50,'pending_review',root,'CI root');
  RAISE EXCEPTION 'root identity impersonation accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  INSERT INTO public.cash_receipt_reports(organization_id,amount,status,reported_by,reported_by_name)
  VALUES(a,75,'pending_confirm',worker,'CI foreign receipt');
  RAISE EXCEPTION 'foreign team receipt accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 n:=public.create_assigned_todo_atomic(worker,'CI B todo');
 PERFORM set_config('ci.canonical_todo_b',n::text,true);
 UPDATE public.notices SET status='done' WHERE id=n;
 IF NOT EXISTS(SELECT 1 FROM public.notices WHERE id=n AND status='done' AND user_id=worker)
 THEN RAISE EXCEPTION 'B todo not completed'; END IF;
 BEGIN PERFORM public.create_assigned_todo_atomic(root,'CI outside todo');
 RAISE EXCEPTION 'cross-team todo accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.upsert_employee_pay_setting_atomic(worker,'daily',2000,'2026-12-01',NULL);
 RAISE EXCEPTION 'B worker set salary'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 INSERT INTO public.attendance_corrections(id,organization_id,user_id,attendance_id,proposed_clock_in_at,reason)
 VALUES('f1720000-0000-4000-8000-000000000004',b,worker,current_setting('ci.canonical_shift_b')::uuid,now(),'CI B correction');
 IF NOT EXISTS(SELECT 1 FROM public.attendance_corrections WHERE user_id=worker) THEN RAISE EXCEPTION 'B correction missing'; END IF;
 BEGIN
 INSERT INTO public.attendance_corrections(organization_id,user_id,attendance_id,proposed_clock_in_at,reason)
 VALUES(b,worker,current_setting('ci.canonical_shift_a')::uuid,now(),'CI foreign correction');
 RAISE EXCEPTION 'cross-team attendance reference accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $worker$;
-- Independent B owner can process B-worker records; A owner cannot.
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000003","role":"authenticated"}',true);
DO $owner$
DECLARE b uuid:='ac720000-0000-4000-8000-000000000002';
 worker uuid:=current_setting('ci.canonical_b_profile')::uuid;
 owner_id uuid:='bc720000-0000-4000-8000-000000000002';
 st uuid;
BEGIN
 IF NOT public.current_user_is_boss_like() OR public.current_user_org_id() IS DISTINCT FROM b THEN RAISE EXCEPTION 'B owner invalid'; END IF;
 IF (SELECT count(*) FROM public.audit_logs WHERE organization_id=b AND actor_id=worker AND action IN ('expense.create','receipt.create','advance.create','todo.assign','todo.complete'))<>5
 THEN RAISE EXCEPTION 'B business audit wrong actor or missing'; END IF;
 PERFORM public.review_cash_receipt_atomic('f1720000-0000-4000-8000-000000000002','confirm');
 PERFORM public.settle_employee_advances_atomic(ARRAY['f1720000-0000-4000-8000-000000000003'::uuid]);
 PERFORM public.upsert_employee_pay_setting_atomic(worker,'daily',2000,'2026-12-01',NULL);
 INSERT INTO public.salary_entries(id,organization_id,user_id,user_name,period_year,period_month,entry_date,category,amount,title,status,created_by)
 VALUES('f1720000-0000-4000-8000-000000000005',b,worker,'CI B worker',2026,12,'2026-12-01','base',1000,'CI B wage','confirmed',owner_id),
 ('f1720000-0000-4000-8000-000000000006',b,owner_id,'CI B owner',2026,12,'2026-12-01','base',9000,'CI B owner wage','confirmed',owner_id);
 INSERT INTO public.salary_payments(id,organization_id,employee_id,employee_name,settlement_year,settlement_month,amount,paid_on,created_by)
 VALUES('f1720000-0000-4000-8000-000000000007',b,worker,'CI B worker',2026,12,500,'2026-12-03',owner_id);
 PERFORM public.correct_salary_entry_atomic('f1720000-0000-4000-8000-000000000005',1200,NULL,NULL,false,'CI correction',(SELECT updated_at FROM public.salary_entries WHERE id='f1720000-0000-4000-8000-000000000005'));
 st:=(public.confirm_salary_statement(worker,2026,12)).id;
 PERFORM public.release_salary_statement(st);
 PERFORM set_config('ci.canonical_salary_b',st::text,true);
 IF NOT EXISTS(SELECT 1 FROM public.cash_receipt_reports WHERE id='f1720000-0000-4000-8000-000000000002' AND status='confirmed' AND confirmed_by=owner_id)
 OR NOT EXISTS(SELECT 1 FROM public.employee_advances WHERE id='f1720000-0000-4000-8000-000000000003' AND status='settled')
 THEN RAISE EXCEPTION 'B owner review failed'; END IF;
END $owner$;
-- Return to the same canonical person as B worker: personal payroll only.
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000002"}',true);
DO $$ BEGIN
 IF (SELECT amount FROM public.salary_entries WHERE id='f1720000-0000-4000-8000-000000000005') IS DISTINCT FROM 1200::numeric
 OR EXISTS(SELECT 1 FROM public.salary_entries WHERE id='f1720000-0000-4000-8000-000000000006')
 OR NOT EXISTS(SELECT 1 FROM public.employee_pay_settings WHERE user_id=current_setting('ci.canonical_b_profile')::uuid AND base_amount=2000)
 OR NOT EXISTS(SELECT 1 FROM public.salary_payments WHERE id='f1720000-0000-4000-8000-000000000007')
 OR NOT EXISTS(SELECT 1 FROM public.salary_entry_corrections WHERE salary_entry_id='f1720000-0000-4000-8000-000000000005')
 OR NOT EXISTS(SELECT 1 FROM public.salary_statements WHERE id=current_setting('ci.canonical_salary_b')::uuid AND status='released')
 THEN RAISE EXCEPTION 'B worker payroll isolation failed'; END IF;
END $$;
-- A owner (same Auth sub as B worker) must not see or mutate B financial records.
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000001"}',true);
DO $$ DECLARE t text; n bigint; BEGIN
 FOREACH t IN ARRAY ARRAY['expense_reports','cash_receipt_reports','employee_advances','employee_pay_settings','salary_entries','salary_payments','salary_entry_corrections','salary_statements','notices','attendance_corrections','audit_logs'] LOOP
  EXECUTE format('SELECT count(*) FROM public.%I WHERE organization_id=$1',t) INTO n USING 'ac720000-0000-4000-8000-000000000002'::uuid;
  IF n<>0 THEN RAISE EXCEPTION 'A owner saw B domain %',t; END IF;
 END LOOP;
 BEGIN PERFORM public.upsert_employee_pay_setting_atomic(current_setting('ci.canonical_b_profile')::uuid,'daily',9999,'2026-12-01',NULL);
 RAISE EXCEPTION 'A owner changed B salary'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
