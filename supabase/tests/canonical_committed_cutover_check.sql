-- Run on a fresh connection to the synthetic source after cutover COMMIT.
BEGIN READ ONLY;
DO $$ BEGIN
 IF public.candidate_runtime_contract() IS DISTINCT FROM 'canonical-v1'
 OR EXISTS (
  SELECT 1 FROM public.organization_memberships
  WHERE user_id='98700000-0000-4000-8000-000000000003'
 )
 OR NOT EXISTS (
  SELECT 1 FROM workspace_private.candidate_cutover_membership_archive
  WHERE original_row->>'user_id'='98700000-0000-4000-8000-000000000003'
    AND original_row->>'organization_id'='a7100000-0000-4000-8000-000000000001'
 )
 OR has_function_privilege('service_role','public.workspace_switch_target(uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'Expected committed canonical contract and archived legacy membership'; END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b7100000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"b7100000-0000-4000-8000-000000000001","aal":"aal1","session_id":"98700000-0000-4000-8000-000000000001","role":"authenticated"}',true);
DO $$ BEGIN
 IF public.candidate_current_workspace()->>'account_id' IS DISTINCT FROM 'b7100000-0000-4000-8000-000000000001'
 OR (SELECT array_agg(id ORDER BY id) FROM public.sites) IS DISTINCT FROM
  ARRAY['c7100000-0000-4000-8000-000000000001'::uuid]
 THEN RAISE EXCEPTION 'Committed cutover changed Auth identity or exposed a foreign site'; END IF;
END $$;
ROLLBACK;
