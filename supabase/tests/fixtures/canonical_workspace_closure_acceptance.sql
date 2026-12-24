-- Candidate-only acceptance: owner may schedule and cancel a reversible
-- closure request after both exports. No business row or Auth identity is
-- deleted by these browser-callable functions.
-- Earlier candidate scenarios deliberately leave work in progress. Close only
-- those rollback-only fixtures before testing the successful request path.
UPDATE public.attendance SET status='clocked_out',clock_out_at=coalesce(clock_out_at,clock_timestamp())
 WHERE organization_id='ac720000-0000-4000-8000-000000000002' AND status='clocked_in';
UPDATE public.line_flow_drafts SET flow_status='completed'
 WHERE organization_id='ac720000-0000-4000-8000-000000000002'
 AND flow_status IN ('collecting','awaiting_confirmation','processing','paused');
UPDATE r2_private.media_objects SET state='stored'
 WHERE organization_id='ac720000-0000-4000-8000-000000000002'
 AND state IN ('reserved','writing','delete_pending');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000003"}',true);

DO $closure_acceptance$ DECLARE v jsonb; v_id uuid; v_cancelled boolean; v_status jsonb;
BEGIN
 IF has_function_privilege('anon','public.candidate_request_workspace_closure(uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.candidate_request_workspace_closure(uuid)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.candidate_request_workspace_closure(uuid)','EXECUTE')
 OR has_function_privilege('anon','public.candidate_cancel_workspace_closure(uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.candidate_cancel_workspace_closure(uuid)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.candidate_cancel_workspace_closure(uuid)','EXECUTE')
 OR has_table_privilege('authenticated','workspace_private.workspace_closure_requests','SELECT')
 THEN RAISE EXCEPTION 'closure ACL invalid'; END IF;

 v:=public.candidate_request_workspace_closure('ac720000-0000-4000-8000-000000000002');
 v_id:=(v->>'request_id')::uuid;
 IF (v->>'organization_id')::uuid IS DISTINCT FROM 'ac720000-0000-4000-8000-000000000002'::uuid
 OR (v->>'scheduled_for')::timestamptz < clock_timestamp()+interval '6 days 23 hours'
 OR (public.candidate_workspace_closure_status('ac720000-0000-4000-8000-000000000002')->>'request_id')::uuid IS DISTINCT FROM v_id
 THEN RAISE EXCEPTION 'closure request shape invalid'; END IF;

 IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE organization_id='ac720000-0000-4000-8000-000000000002'
  AND actor_id='bc720000-0000-4000-8000-000000000002' AND action='workspace.closure.request'
  AND target_id=v_id::text)
 THEN RAISE EXCEPTION 'closure request audit invalid'; END IF;

 BEGIN PERFORM public.candidate_request_workspace_closure('ac720000-0000-4000-8000-000000000002');
  RAISE EXCEPTION 'duplicate closure accepted'; EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 BEGIN PERFORM public.candidate_request_workspace_closure(current_setting('ci.canonical_d_org')::uuid);
  RAISE EXCEPTION 'foreign closure accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.candidate_cancel_workspace_closure(gen_random_uuid());
  RAISE EXCEPTION 'foreign cancellation accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;

 v_cancelled:=public.candidate_cancel_workspace_closure(v_id);
 v_status:=public.candidate_workspace_closure_status('ac720000-0000-4000-8000-000000000002');
 IF NOT v_cancelled OR v_status IS NOT NULL
 THEN RAISE EXCEPTION 'closure cancellation invalid'; END IF;
END $closure_acceptance$;
RESET ROLE;

-- Internal integrity checks run as the database test owner. The application
-- role remains unable to inspect closure metadata directly.
DO $closure_acceptance$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM workspace_private.workspace_closure_requests
  WHERE organization_id='ac720000-0000-4000-8000-000000000002'
  AND cancelled_at IS NOT NULL AND completed_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE organization_id='ac720000-0000-4000-8000-000000000002'
  AND actor_id='bc720000-0000-4000-8000-000000000002' AND action='workspace.closure.cancel'
  AND target_id IN (SELECT id::text FROM workspace_private.workspace_closure_requests
   WHERE organization_id='ac720000-0000-4000-8000-000000000002' AND cancelled_at IS NOT NULL))
 OR NOT EXISTS(SELECT 1 FROM public.organizations WHERE id='ac720000-0000-4000-8000-000000000002')
 OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id='bc720000-0000-4000-8000-000000000002')
 OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id='bc720000-0000-4000-8000-000000000002')
 THEN RAISE EXCEPTION 'closure request altered or deleted live data'; END IF;
END $closure_acceptance$;

-- A new request must fail closed once either required export proof is absent.
DELETE FROM public.audit_logs WHERE organization_id='ac720000-0000-4000-8000-000000000002'
 AND action='workspace.attachment_export';
SET LOCAL ROLE authenticated;
DO $closure_acceptance$ BEGIN
 BEGIN PERFORM public.candidate_request_workspace_closure('ac720000-0000-4000-8000-000000000002');
  RAISE EXCEPTION 'closure without exports accepted'; EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $closure_acceptance$;
RESET ROLE;

-- Permanent deletion remains unavailable. A service worker can only obtain a
-- bounded plan after the waiting period and an independently recorded restore drill.
DO $closure_acceptance$ BEGIN
 IF has_function_privilege('anon','public.candidate_workspace_closure_execution_plan(uuid)','EXECUTE')
 OR has_function_privilege('authenticated','public.candidate_workspace_closure_execution_plan(uuid)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.candidate_workspace_closure_execution_plan(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'closure plan ACL invalid'; END IF;
 INSERT INTO workspace_private.workspace_closure_requests(id,organization_id,requested_by,requested_at,scheduled_for)
 VALUES('ef720000-0000-4000-8000-000000000002','ac720000-0000-4000-8000-000000000002',
  'bc720000-0000-4000-8000-000000000002',clock_timestamp()-interval '8 days',clock_timestamp()-interval '1 day');
END $closure_acceptance$;
SET LOCAL ROLE service_role;
DO $closure_acceptance$ DECLARE v jsonb;
BEGIN
 v:=public.candidate_workspace_closure_execution_plan('ef720000-0000-4000-8000-000000000002');
 IF (v->>'ready')::boolean OR NOT (v->'blockers' ? 'restore_not_verified')
 THEN RAISE EXCEPTION 'closure plan accepted without restore proof'; END IF;
END $closure_acceptance$;
RESET ROLE;
INSERT INTO public.audit_logs(organization_id,actor_id,actor_name,action,target_type,target_id,result)
VALUES('ac720000-0000-4000-8000-000000000002','bc720000-0000-4000-8000-000000000002','B Owner',
 'workspace.backup.restore_verified','closure_request','ef720000-0000-4000-8000-000000000002','ok');
SET LOCAL ROLE service_role;
DO $closure_acceptance$ DECLARE v jsonb;
BEGIN
 v:=public.candidate_workspace_closure_execution_plan('ef720000-0000-4000-8000-000000000002');
 IF NOT (v->>'ready')::boolean
 OR (v->>'request_id')::uuid IS DISTINCT FROM 'ef720000-0000-4000-8000-000000000002'::uuid
 OR (v->>'organization_id')::uuid IS DISTINCT FROM 'ac720000-0000-4000-8000-000000000002'::uuid
 OR jsonb_typeof(v->'objects')<>'array'
 OR (v->>'object_count')::bigint IS DISTINCT FROM jsonb_array_length(v->'objects')
 THEN RAISE EXCEPTION 'closure execution plan invalid'; END IF;
END $closure_acceptance$;
RESET ROLE;

-- The worker freezes targets, leases one bounded batch, and accepts only
-- receipts tied to that active lease. Conflicting or unknown receipts fail closed.
DO $closure_acceptance$ BEGIN
 IF has_function_privilege('anon','public.candidate_claim_workspace_closure_objects(uuid,integer)','EXECUTE')
 OR has_function_privilege('authenticated','public.candidate_claim_workspace_closure_objects(uuid,integer)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.candidate_claim_workspace_closure_objects(uuid,integer)','EXECUTE')
 OR has_function_privilege('authenticated','public.candidate_record_workspace_object_deleted(uuid,uuid,text,text,text)','EXECUTE')
 OR has_table_privilege('service_role','workspace_private.workspace_closure_object_receipts','SELECT')
 THEN RAISE EXCEPTION 'closure worker ACL invalid'; END IF;
END $closure_acceptance$;
SET LOCAL ROLE service_role;
DO $closure_acceptance$ DECLARE v jsonb;
BEGIN
 v:=public.candidate_prepare_workspace_closure_objects('ef720000-0000-4000-8000-000000000002');
 IF (v->>'total')::bigint<>(v->>'pending')::bigint+(v->>'deleting')::bigint+(v->>'deleted')::bigint
 THEN RAISE EXCEPTION 'closure receipt preparation invalid'; END IF;
END $closure_acceptance$;
RESET ROLE;
SAVEPOINT closure_manifest_changed;
UPDATE workspace_private.workspace_closure_object_receipts
 SET byte_size=coalesce(byte_size,0)+1
 WHERE request_id='ef720000-0000-4000-8000-000000000002';
SET LOCAL ROLE service_role;
DO $changed_manifest$ BEGIN
 BEGIN
  PERFORM public.candidate_prepare_workspace_closure_objects('ef720000-0000-4000-8000-000000000002');
  RAISE EXCEPTION 'modified closure inventory was accepted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN
  IF SQLERRM<>'closure object inventory changed' THEN RAISE; END IF;
 END;
END $changed_manifest$;
RESET ROLE;
ROLLBACK TO SAVEPOINT closure_manifest_changed;
RELEASE SAVEPOINT closure_manifest_changed;

-- Preparing objects commits the transition to irreversible execution.
SET LOCAL ROLE authenticated;
DO $cancel_prepared$ BEGIN
 BEGIN
  PERFORM public.candidate_cancel_workspace_closure('ef720000-0000-4000-8000-000000000002');
  RAISE EXCEPTION 'prepared closure was cancelled';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN
  IF SQLERRM<>'closure execution already started' THEN RAISE; END IF;
 END;
END $cancel_prepared$;
RESET ROLE;
INSERT INTO workspace_private.workspace_closure_object_receipts(request_id,kind,object_key,logical_path,byte_size,sha256)
VALUES('ef720000-0000-4000-8000-000000000002','media','test/receipt-only','test/receipt-only',1,'fixture');
SET LOCAL ROLE service_role;
DO $closure_acceptance$ DECLARE v jsonb;v_obj jsonb;v_lease uuid;v_kind text;v_key text;
BEGIN
 v:=public.candidate_claim_workspace_closure_objects('ef720000-0000-4000-8000-000000000002',25);
 v_lease:=(v->>'lease_token')::uuid;v_obj:=v->'objects'->0;
 IF v_lease IS NULL OR v_obj IS NULL OR jsonb_array_length(v->'objects')>25
 THEN RAISE EXCEPTION 'closure object claim invalid'; END IF;
 v_kind:=v_obj->>'kind';v_key:=v_obj->>'object_key';
 v:=public.candidate_record_workspace_object_deleted('ef720000-0000-4000-8000-000000000002',v_lease,v_kind,v_key,'r2-delete-204-head-404');
 IF (v->>'idempotent')::boolean THEN RAISE EXCEPTION 'first deletion receipt marked idempotent'; END IF;
 v:=public.candidate_record_workspace_object_deleted('ef720000-0000-4000-8000-000000000002',v_lease,v_kind,v_key,'r2-delete-204-head-404');
 IF NOT (v->>'idempotent')::boolean THEN RAISE EXCEPTION 'deletion receipt retry not idempotent'; END IF;
 BEGIN PERFORM public.candidate_record_workspace_object_deleted('ef720000-0000-4000-8000-000000000002',v_lease,v_kind,v_key,'different-receipt');
  RAISE EXCEPTION 'conflicting deletion receipt accepted'; EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 v:=public.candidate_workspace_closure_object_status('ef720000-0000-4000-8000-000000000002');
 IF (v->>'deleted')::bigint<1 OR (v->>'total')::bigint<>(v->>'pending')::bigint+(v->>'deleting')::bigint+(v->>'deleted')::bigint
 THEN RAISE EXCEPTION 'closure worker status invalid'; END IF;
END $closure_acceptance$;
RESET ROLE;

-- Finalization is service-only and atomic. Synthetic tenant B is removed only
-- after every frozen object has a deletion receipt; Auth and tenant D survive.
RESET ROLE;
UPDATE workspace_private.workspace_closure_object_receipts SET status='deleted',deleted_at=coalesce(deleted_at,clock_timestamp()),
 receipt=coalesce(receipt,'fixture-r2-delete-204-head-404'),lease_token=NULL,lease_until=NULL
 WHERE request_id='ef720000-0000-4000-8000-000000000002';
SAVEPOINT closure_without_receipts;
DELETE FROM workspace_private.workspace_closure_object_receipts
 WHERE request_id='ef720000-0000-4000-8000-000000000002';
SET LOCAL ROLE service_role;
DO $missing_receipts$ BEGIN
 BEGIN
  PERFORM public.candidate_finalize_workspace_closure('ef720000-0000-4000-8000-000000000002');
  RAISE EXCEPTION 'closure unexpectedly completed without R2 receipts';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN
  IF SQLERRM<>'verified R2 deletion receipts required' THEN RAISE; END IF;
 END;
END $missing_receipts$;
RESET ROLE;
DO $missing_receipts$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.organizations WHERE id='ac720000-0000-4000-8000-000000000002')
 OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id='bc720000-0000-4000-8000-000000000002')
 OR EXISTS(SELECT 1 FROM workspace_private.workspace_closure_final_audit
  WHERE request_id='ef720000-0000-4000-8000-000000000002')
 THEN RAISE EXCEPTION 'rejected closure changed tenant, Auth or final audit'; END IF;
END $missing_receipts$;
ROLLBACK TO SAVEPOINT closure_without_receipts;
RELEASE SAVEPOINT closure_without_receipts;

DO $closure_acceptance$ DECLARE v_document uuid;
BEGIN
 SELECT id INTO v_document FROM public.billing_documents
 WHERE organization_id='ac720000-0000-4000-8000-000000000002' AND status IN ('issued','void') LIMIT 1;
 IF v_document IS NULL THEN RAISE EXCEPTION 'issued billing fixture required'; END IF;
 BEGIN
  DELETE FROM public.billing_documents WHERE id=v_document;
  RAISE EXCEPTION 'issued billing deletion accepted outside closure' USING ERRCODE='P0002';
 EXCEPTION WHEN raise_exception THEN
  IF SQLSTATE='P0002' THEN RAISE; END IF;
  IF SQLERRM<>'正式或作廢請款文件不可刪除' THEN RAISE; END IF;
 END;
 IF NOT EXISTS(SELECT 1 FROM public.billing_documents WHERE id=v_document)
 THEN RAISE EXCEPTION 'issued billing protection altered data'; END IF;
END $closure_acceptance$;
DO $closure_acceptance$ BEGIN
 IF has_function_privilege('anon','public.candidate_finalize_workspace_closure(uuid)','EXECUTE')
 OR has_function_privilege('authenticated','public.candidate_finalize_workspace_closure(uuid)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.candidate_finalize_workspace_closure(uuid)','EXECUTE')
 OR has_table_privilege('service_role','workspace_private.workspace_closure_final_audit','SELECT')
 THEN RAISE EXCEPTION 'closure finalizer ACL invalid'; END IF;
END $closure_acceptance$;
SET LOCAL ROLE service_role;
DO $closure_acceptance$ DECLARE v jsonb;
BEGIN
 v:=public.candidate_finalize_workspace_closure('ef720000-0000-4000-8000-000000000002');
 IF NOT (v->>'completed')::boolean OR (v->>'auth_preserved')::integer<1
 THEN RAISE EXCEPTION 'closure finalization result invalid'; END IF;
END $closure_acceptance$;
RESET ROLE;
DO $closure_acceptance$ BEGIN
 IF EXISTS(SELECT 1 FROM public.organizations WHERE id='ac720000-0000-4000-8000-000000000002')
 OR EXISTS(SELECT 1 FROM public.profiles WHERE organization_id='ac720000-0000-4000-8000-000000000002')
 OR EXISTS(SELECT 1 FROM public.organization_memberships WHERE organization_id='ac720000-0000-4000-8000-000000000002')
 OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id='bc720000-0000-4000-8000-000000000002')
 OR NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=current_setting('ci.canonical_d_org')::uuid)
 OR NOT EXISTS(SELECT 1 FROM public.organization_memberships
  WHERE user_id='bc720000-0000-4000-8000-000000000002' AND organization_id=current_setting('ci.canonical_d_org')::uuid)
 OR NOT EXISTS(SELECT 1 FROM workspace_private.account_actors
  WHERE account_id='bc720000-0000-4000-8000-000000000002' AND organization_id=current_setting('ci.canonical_d_org')::uuid)
 OR NOT EXISTS(SELECT 1 FROM workspace_private.workspace_closure_requests
  WHERE id='ef720000-0000-4000-8000-000000000002' AND completed_at IS NOT NULL)
 OR NOT EXISTS(SELECT 1 FROM workspace_private.workspace_closure_final_audit
  WHERE request_id='ef720000-0000-4000-8000-000000000002' AND owner_account_id='bc720000-0000-4000-8000-000000000002')
 THEN RAISE EXCEPTION 'closure finalization isolation invalid'; END IF;
END $closure_acceptance$;
DO $closure_acceptance$ DECLARE v_session uuid;v_actor uuid;
BEGIN
 SELECT s.id INTO v_session FROM auth.sessions s
 WHERE s.user_id='bc720000-0000-4000-8000-000000000002'
  AND (s.not_after IS NULL OR s.not_after>now())
 ORDER BY s.created_at DESC LIMIT 1;
 v_actor:=workspace_private.candidate_profile_for('bc720000-0000-4000-8000-000000000002',v_session);
 IF v_actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles
  WHERE id=v_actor AND organization_id=current_setting('ci.canonical_d_org')::uuid)
 THEN RAISE EXCEPTION 'surviving Auth identity cannot resolve joined workspace'; END IF;
END $closure_acceptance$;
