-- Rollback-only candidate. A second canonical person is initially an A member
-- and creates their OWN team D. This is the inverse of the A-owner/B-worker
-- case and proves owner-only operations when business profile != auth.uid().
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true);
SELECT set_config('request.jwt.claims','{}',true);
INSERT INTO auth.users(id,email) VALUES('bc720000-0000-4000-8000-000000000003','ci-canonical-d@example.invalid');
INSERT INTO public.profiles(id,organization_id,name,role,access_template,account_status)
VALUES('bc720000-0000-4000-8000-000000000003','ac720000-0000-4000-8000-000000000001','CI D owner','employee','member','active');
INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES
 ('dc720000-0000-4000-8000-000000000006','bc720000-0000-4000-8000-000000000003',now(),now()),
 ('dc720000-0000-4000-8000-000000000007','bc720000-0000-4000-8000-000000000003',now(),now());
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000003","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000006"}',true);
SELECT set_config('ci.canonical_d_org',v->>'organization_id',true),set_config('ci.canonical_d_profile',v->>'profile_id',true)
 FROM (SELECT public.candidate_provision_my_workspace(NULL,'CI canonical D') v) s;
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT public.candidate_bind_workspace_session('bc720000-0000-4000-8000-000000000003','dc720000-0000-4000-8000-000000000006','dc720000-0000-4000-8000-000000000007',current_setting('ci.canonical_d_org')::uuid);
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM auth.users WHERE id=current_setting('ci.canonical_d_profile')::uuid)
 OR (SELECT count(*) FROM public.organization_memberships WHERE user_id='bc720000-0000-4000-8000-000000000003')<>2
 THEN RAISE EXCEPTION 'D ownership created extra Auth user or invalid memberships'; END IF;
END $$;
INSERT INTO public.sites(id,organization_id,name) VALUES('cc720000-0000-4000-8000-000000000005',current_setting('ci.canonical_d_org')::uuid,'CI D site');
INSERT INTO public.quotations(id,organization_id,project_id,title,tax_mode,workflow_status,quote_number,created_by) VALUES
 ('f3720000-0000-4000-8000-000000000001',current_setting('ci.canonical_d_org')::uuid,'cc720000-0000-4000-8000-000000000005','CI D quote','zero','accepted','CI-D-QUOTE',current_setting('ci.canonical_d_profile')::uuid),
 ('f3720000-0000-4000-8000-000000000002','ac720000-0000-4000-8000-000000000001','cc720000-0000-4000-8000-000000000001','CI A quote','zero','accepted','CI-A-QUOTE','bc720000-0000-4000-8000-000000000001'),
 ('f3720000-0000-4000-8000-000000000003','ac720000-0000-4000-8000-000000000002','cc720000-0000-4000-8000-000000000002','CI B quote','zero','accepted','CI-B-QUOTE','bc720000-0000-4000-8000-000000000002');
INSERT INTO public.billing_milestones(id,organization_id,quotation_id,code,title,planned_amount,status,created_by) VALUES
 ('f3720000-0000-4000-8000-000000000004',current_setting('ci.canonical_d_org')::uuid,'f3720000-0000-4000-8000-000000000001','CI-D-M','CI D milestone',100,'billed',current_setting('ci.canonical_d_profile')::uuid),
 ('f3720000-0000-4000-8000-000000000005','ac720000-0000-4000-8000-000000000002','f3720000-0000-4000-8000-000000000003','CI-B-M','CI B milestone',100,'billed','bc720000-0000-4000-8000-000000000002');
INSERT INTO public.billing_documents(id,organization_id,quotation_id,milestone_id,document_number,title,status,tax_mode,amount_before_tax,amount_after_tax,snapshot,created_by) VALUES
 ('f3720000-0000-4000-8000-000000000006',current_setting('ci.canonical_d_org')::uuid,'f3720000-0000-4000-8000-000000000001','f3720000-0000-4000-8000-000000000004','CI-D-DOC','CI D issued','issued','zero',100,100,'{"original":100}',current_setting('ci.canonical_d_profile')::uuid),
 ('f3720000-0000-4000-8000-000000000007','ac720000-0000-4000-8000-000000000002','f3720000-0000-4000-8000-000000000003','f3720000-0000-4000-8000-000000000005','CI-B-DOC','CI B issued','issued','zero',100,100,'{"original":100}','bc720000-0000-4000-8000-000000000002');
INSERT INTO public.cash_receipt_reports(id,organization_id,site_id,quotation_id,amount,status,reported_by,reported_by_name)
VALUES('f3720000-0000-4000-8000-000000000008',current_setting('ci.canonical_d_org')::uuid,'cc720000-0000-4000-8000-000000000005','f3720000-0000-4000-8000-000000000001',200,'confirmed',current_setting('ci.canonical_d_profile')::uuid,'CI D owner');

-- A owner is a B worker, not a B administrator.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000002"}',true);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.quotations) OR EXISTS(SELECT 1 FROM public.billing_documents)
 THEN RAISE EXCEPTION 'B worker inherited A quote authority'; END IF;
 BEGIN PERFORM public.manage_billing_record('f3720000-0000-4000-8000-000000000003','f3720000-0000-4000-8000-000000000007','void_document');
 RAISE EXCEPTION 'B worker voided document'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
-- B owner changes the profile through the existing protected RPC, not a raw UPDATE.
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000003"}',true);
SELECT (public.boss_set_member_access(current_setting('ci.canonical_b_profile')::uuid,NULL,'admin',false)).access_template;
RESET ROLE;
UPDATE public.organization_memberships SET role='admin' WHERE user_id='bc720000-0000-4000-8000-000000000001' AND organization_id='ac720000-0000-4000-8000-000000000002';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000002"}',true);
DO $admin$
DECLARE b uuid:='ac720000-0000-4000-8000-000000000002'; p uuid:=current_setting('ci.canonical_b_profile')::uuid;
 q uuid:='f3720000-0000-4000-8000-000000000003'; v uuid:='f3720000-0000-4000-8000-000000000009';
BEGIN
 IF public.current_user_role() IS DISTINCT FROM 'admin' OR public.current_user_is_boss_like()
 OR (SELECT count(*) FROM public.quotations)<>1 THEN RAISE EXCEPTION 'B admin scope incorrect'; END IF;
 BEGIN PERFORM public.workspace_create_invite('member'); RAISE EXCEPTION 'B admin issued invitation'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.quotation_versions(id,organization_id,quotation_id,version_no,quote_number,snapshot,exported_by)
 VALUES(v,b,q,1,'CI-B-QUOTE','{}',auth.uid());
 RAISE EXCEPTION 'B admin exported as canonical A root'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 INSERT INTO public.quotation_versions(id,organization_id,quotation_id,version_no,quote_number,snapshot,exported_by)
 VALUES(v,b,q,1,'CI-B-QUOTE','{}',p);
 PERFORM public.manage_billing_record(q,'f3720000-0000-4000-8000-000000000007','void_document');
 IF NOT EXISTS(SELECT 1 FROM public.billing_documents WHERE id='f3720000-0000-4000-8000-000000000007' AND status='void' AND voided_by=p)
 THEN RAISE EXCEPTION 'B admin void attributed to root'; END IF;
 BEGIN PERFORM public.get_quote_version_delete_preview(v); RAISE EXCEPTION 'B admin gained owner-only permanent deletion'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $admin$;
-- B owner changes the profile through the existing protected RPC, not a raw UPDATE.
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000003"}',true);
SELECT (public.boss_set_member_access(current_setting('ci.canonical_b_profile')::uuid,NULL,'member',false)).access_template;
RESET ROLE;
UPDATE public.organization_memberships SET role='member' WHERE user_id='bc720000-0000-4000-8000-000000000001' AND organization_id='ac720000-0000-4000-8000-000000000002';
-- D owner with a non-owner canonical root exercises owner-only APIs and RLS.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000003","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000007"}',true);
DO $owner$
DECLARE org uuid:=current_setting('ci.canonical_d_org')::uuid; actor uuid:=current_setting('ci.canonical_d_profile')::uuid;
 q uuid:='f3720000-0000-4000-8000-000000000001'; d uuid:='f3720000-0000-4000-8000-000000000006';
 v uuid:='f3720000-0000-4000-8000-000000000010'; spare uuid:='f3720000-0000-4000-8000-000000000011'; otherpay uuid:='f3720000-0000-4000-8000-000000000012'; rid uuid:='f3720000-0000-4000-8000-000000000008'; pid uuid; preview jsonb;
BEGIN
 IF NOT public.current_user_is_boss_like() OR public.current_user_org_id() IS DISTINCT FROM org
 OR (SELECT count(*) FROM public.quotations)<>1 THEN RAISE EXCEPTION 'D owner scope incorrect'; END IF;
 PERFORM set_config('ci.d_invite',public.workspace_create_invite('admin')->>'code',true);
 BEGIN PERFORM public.workspace_create_invite('owner'); RAISE EXCEPTION 'owner invitation accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 INSERT INTO public.quotation_versions(id,organization_id,quotation_id,version_no,quote_number,snapshot,exported_by)
 VALUES(v,org,q,1,'CI-D-QUOTE','{"original":100}',actor);
 UPDATE public.quotation_versions SET deleted_at=now(),deleted_by=actor,delete_reason='CI version soft delete' WHERE id=v;
 IF NOT EXISTS(SELECT 1 FROM public.quotation_versions WHERE id=v AND deleted_by=actor) THEN RAISE EXCEPTION 'version soft delete actor incorrect'; END IF;
 PERFORM public.manage_billing_record(q,d,'void_document');
 IF NOT EXISTS(SELECT 1 FROM public.billing_documents WHERE id=d AND voided_by=actor AND status='void' AND snapshot='{"original":100}')
 THEN RAISE EXCEPTION 'D void actor/snapshot incorrect'; END IF;
 pid:=(public.link_receipt_payment(rid,NULL,'cash')).payment_id;
 IF NOT EXISTS(SELECT 1 FROM public.receipt_payment_links WHERE receipt_id=rid AND linked_by=actor)
 OR NOT EXISTS(SELECT 1 FROM public.customer_payments WHERE id=pid AND created_by=actor) THEN RAISE EXCEPTION 'linked receipt actor incorrect'; END IF;
 PERFORM public.void_linked_receipt_payment(rid,'CI linked void');
 IF NOT EXISTS(SELECT 1 FROM public.cash_receipt_reports WHERE id=rid AND status='cancelled')
 OR NOT EXISTS(SELECT 1 FROM public.customer_payments WHERE id=pid AND status='void') THEN RAISE EXCEPTION 'linked void not atomic'; END IF;
 preview:=public.get_quote_version_delete_preview(v);
 PERFORM public.delete_quote_version_confirmed(v,preview);
 IF EXISTS(SELECT 1 FROM public.quotation_versions WHERE id=v) THEN RAISE EXCEPTION 'D version deletion failed'; END IF;
 preview:=public.get_billing_delete_preview('document',d);
 PERFORM public.delete_billing_confirmed('document',d,preview);
 IF EXISTS(SELECT 1 FROM public.billing_documents WHERE id=d) THEN RAISE EXCEPTION 'D billing deletion failed'; END IF;
 -- Direct credit/refund policies must resolve the secondary owner profile.
 INSERT INTO public.quotations(id,organization_id,project_id,title,tax_mode,workflow_status,quote_number,created_by)
 VALUES(spare,org,'cc720000-0000-4000-8000-000000000005','CI D spare','zero','accepted','CI-D-SPARE',actor);
 INSERT INTO public.customer_payments(id,organization_id,quotation_id,payment_number,amount,method,status,created_by)
 VALUES(otherpay,org,spare,'CI-D-OTHER',100,'cash','confirmed',actor);
 INSERT INTO public.customer_credit_notes(organization_id,quotation_id,credit_number,amount,reason,created_by)
 VALUES(org,spare,'CI-D-CREDIT',10,'CI credit',actor);
 INSERT INTO public.customer_refunds(organization_id,quotation_id,payment_id,refund_number,amount,method,reason,created_by)
 VALUES(org,spare,otherpay,'CI-D-REFUND',10,'cash','CI refund',actor);
 IF NOT EXISTS(SELECT 1 FROM public.customer_credit_notes WHERE quotation_id=spare AND created_by=actor)
 OR NOT EXISTS(SELECT 1 FROM public.customer_refunds WHERE quotation_id=spare AND created_by=actor)
 THEN RAISE EXCEPTION 'D credit/refund policies rejected owner'; END IF;
 UPDATE public.quotations SET deleted_at=now(),deleted_by=actor,delete_reason='CI quote soft delete' WHERE id=spare;
 IF NOT EXISTS(SELECT 1 FROM public.quotations WHERE id=spare AND deleted_by=actor) THEN RAISE EXCEPTION 'D quote soft delete actor incorrect'; END IF;
 preview:=public.get_quote_delete_preview(spare);
 PERFORM public.delete_quote_confirmed(spare,preview);
 IF EXISTS(SELECT 1 FROM public.quotations WHERE id=spare) OR EXISTS(SELECT 1 FROM public.customer_payments WHERE id=otherpay)
 OR EXISTS(SELECT 1 FROM public.customer_credit_notes WHERE quotation_id=spare) OR EXISTS(SELECT 1 FROM public.customer_refunds WHERE quotation_id=spare)
 THEN RAISE EXCEPTION 'D quote scoped cascade incomplete'; END IF;
 IF (SELECT count(*) FROM public.audit_logs WHERE organization_id=org AND actor_id=actor AND action IN ('receipt.link_payment','receipt_payment.void','quotation.version.delete','billing.document.delete','quotation.delete'))<>5
 THEN RAISE EXCEPTION 'D business audit actor incorrect'; END IF;
 BEGIN PERFORM public.get_quote_delete_preview('f3720000-0000-4000-8000-000000000002');
 RAISE EXCEPTION 'D owner read A quote preview'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $owner$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM workspace_private.invites WHERE code=current_setting('ci.d_invite')::uuid
  AND organization_id=current_setting('ci.canonical_d_org')::uuid AND invited_by=current_setting('ci.canonical_d_profile')::uuid
  AND role='admin') THEN RAISE EXCEPTION 'D invite used wrong team/profile'; END IF;
END $$;
SET LOCAL ROLE authenticated;
-- Same canonical D person, original A member session: no D owner access.
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000003","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000006"}',true);
DO $$ BEGIN
 IF public.current_user_is_boss_like() OR EXISTS(SELECT 1 FROM public.quotations) THEN RAISE EXCEPTION 'D owner leaked into A member'; END IF;
 BEGIN PERFORM public.workspace_create_invite('member'); RAISE EXCEPTION 'A member inherited D invite rights'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.get_quote_delete_preview('f3720000-0000-4000-8000-000000000001');
 RAISE EXCEPTION 'A member read D quote preview'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
-- A owner cannot access D despite sharing team A with the D person.
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000001"}',true);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.quotations)<>1 OR EXISTS(SELECT 1 FROM public.quotations WHERE id='f3720000-0000-4000-8000-000000000001')
 THEN RAISE EXCEPTION 'A owner saw foreign quote'; END IF;
END $$;
