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
