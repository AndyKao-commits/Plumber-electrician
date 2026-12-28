-- CI-only populated legacy conversion + pre-commit rollback. No deployed DB.
BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.profiles) OR EXISTS(SELECT 1 FROM auth.users)
 OR to_regprocedure('public.candidate_runtime_contract()') IS NOT NULL
 THEN RAISE EXCEPTION 'expected empty legacy CI database'; END IF;
END $$;
INSERT INTO public.organizations(id,name) VALUES
 ('ac730000-0000-4000-8000-000000000001','CI legacy team'),
 ('ac730000-0000-4000-8000-000000000002','CI other team');
INSERT INTO auth.users(id,email) VALUES
 ('bc730000-0000-4000-8000-000000000001','ci-legacy-owner@example.invalid');
INSERT INTO public.profiles(id,organization_id,name,role,access_template,account_status,line_user_id) VALUES
 ('bc730000-0000-4000-8000-000000000001','ac730000-0000-4000-8000-000000000001','CI existing owner','boss','owner','active','ci-legacy-line'),
 ('bc730000-0000-4000-8000-000000000002','ac730000-0000-4000-8000-000000000001','CI archived worker','employee','member','disabled',NULL);
INSERT INTO public.sites(id,organization_id,name) VALUES
 ('cc730000-0000-4000-8000-000000000001','ac730000-0000-4000-8000-000000000001','CI existing site'),
 ('cc730000-0000-4000-8000-000000000002','ac730000-0000-4000-8000-000000000002','CI unrelated site');
INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES
 ('dc730000-0000-4000-8000-000000000001','bc730000-0000-4000-8000-000000000001',now(),now());
INSERT INTO public.attendance(id,organization_id,user_id,status,clock_in_at,clock_out_at)
 VALUES('fc730000-0000-4000-8000-000000000001','ac730000-0000-4000-8000-000000000001',
 'bc730000-0000-4000-8000-000000000002','clocked_out','2026-12-01 08:00+08','2026-12-01 16:00+08');
INSERT INTO public.salary_entries(id,organization_id,user_id,user_name,period_year,period_month,entry_date,category,amount,title,status,created_by)
 VALUES('fc730000-0000-4000-8000-000000000002','ac730000-0000-4000-8000-000000000001',
 'bc730000-0000-4000-8000-000000000002','CI archived worker',2026,12,'2026-12-01','base',2000,'CI historical wage','confirmed',
 'bc730000-0000-4000-8000-000000000001');

INSERT INTO public.line_flow_drafts(organization_id,profile_id,line_user_id,flow_type,flow_status)
 VALUES('ac730000-0000-4000-8000-000000000001','bc730000-0000-4000-8000-000000000001','ci-legacy-line','todos','completed');
INSERT INTO r2_private.media_objects(id,organization_id,actor_id,site_id,purpose,object_key,content_type,byte_size,sha256,state)
 VALUES('fc730000-0000-4000-8000-000000000004','ac730000-0000-4000-8000-000000000001',
 'bc730000-0000-4000-8000-000000000001','cc730000-0000-4000-8000-000000000001','site_photo',
 'ac730000-0000-4000-8000-000000000001/bc730000-0000-4000-8000-000000000001/r2/fc730000-0000-4000-8000-000000000004',
 'image/png',100,repeat('a',64),'stored');

\ir fixtures/canonical_cutover_preflight.sql
SELECT pg_temp.assert_canonical_cutover_ready();
DO $$ BEGIN
 IF pg_temp.canonical_cutover_inventory()->>'preserved_disabled_profiles_without_auth'<>'1'
 THEN RAISE EXCEPTION 'archived profile not recognized'; END IF;
 -- Each negative case rolls back its own temporary changes.
 BEGIN
  UPDATE public.profiles SET account_status='active' WHERE id='bc730000-0000-4000-8000-000000000002';
  PERFORM pg_temp.assert_canonical_cutover_ready();
  RAISE EXCEPTION 'active orphan accepted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN
  IF SQLERRM NOT LIKE '%active_profiles_without_auth%' THEN RAISE; END IF;
 END;
 BEGIN
  INSERT INTO auth.users(id,email) VALUES('bc730000-0000-4000-8000-000000000003','w-bc730000-0000-4000-8000-000000000003@workspace.eg.local');
  PERFORM pg_temp.assert_canonical_cutover_ready();
  RAISE EXCEPTION 'legacy internal Auth accepted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN
  IF SQLERRM NOT LIKE '%internal_auth_emails%' THEN RAISE; END IF;
 END;
 BEGIN
  INSERT INTO public.organization_memberships(user_id,organization_id,relationship,role)
    VALUES('bc730000-0000-4000-8000-000000000001','ac730000-0000-4000-8000-000000000002','member','member');
  PERFORM pg_temp.assert_canonical_cutover_ready();
  RAISE EXCEPTION 'extra membership accepted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN
  IF SQLERRM NOT LIKE '%extra_team_memberships%' THEN RAISE; END IF;
 END;
 BEGIN
  INSERT INTO public.line_event_leases(line_user_id,token,expires_at)
    VALUES('ci-legacy-line',gen_random_uuid(),now()+interval '1 minute');
  PERFORM pg_temp.assert_canonical_cutover_ready();
  RAISE EXCEPTION 'active LINE lease accepted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN
  IF SQLERRM NOT LIKE '%live_line_leases%' THEN RAISE; END IF;
 END;
 BEGIN
  INSERT INTO r2_private.media_objects(id,organization_id,actor_id,site_id,purpose,object_key,content_type,byte_size,sha256,state)
    VALUES('fc730000-0000-4000-8000-000000000003','ac730000-0000-4000-8000-000000000001',
    'bc730000-0000-4000-8000-000000000001','cc730000-0000-4000-8000-000000000001','site_photo',
    'ac730000-0000-4000-8000-000000000001/bc730000-0000-4000-8000-000000000001/r2/fc730000-0000-4000-8000-000000000003',
    'image/png',100,repeat('a',64),'writing');
  PERFORM pg_temp.assert_canonical_cutover_ready();
  RAISE EXCEPTION 'unresolved R2 object accepted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN
  IF SQLERRM NOT LIKE '%unfinished_r2_objects%' THEN RAISE; END IF;
 END;
END $$;

-- Preserve exact row content (including IDs, membership, history and login
-- state), checked only in memory. All data is synthetic; never print rows.
CREATE TEMP VIEW legacy_cutover_rows AS
 SELECT 'auth.users' AS relation,to_jsonb(u) AS row_data FROM auth.users u
 UNION ALL SELECT 'auth.sessions',to_jsonb(s) FROM auth.sessions s
 UNION ALL SELECT 'profiles',to_jsonb(p) FROM public.profiles p
 UNION ALL SELECT 'sites',to_jsonb(s) FROM public.sites s
 UNION ALL SELECT 'attendance',to_jsonb(a) FROM public.attendance a
 UNION ALL SELECT 'salary',to_jsonb(s) FROM public.salary_entries s
 UNION ALL SELECT 'audit',to_jsonb(a) FROM public.audit_logs a
 UNION ALL SELECT 'line_drafts',to_jsonb(d) FROM public.line_flow_drafts d
 UNION ALL SELECT 'media',to_jsonb(m) FROM r2_private.media_objects m
 UNION ALL SELECT 'aliases',to_jsonb(c) FROM r2_private.legacy_copies c;
CREATE TEMP TABLE legacy_cutover_snapshot AS SELECT * FROM legacy_cutover_rows;
CREATE FUNCTION pg_temp.assert_legacy_cutover_rows_unchanged()
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$ BEGIN
 IF EXISTS(SELECT * FROM legacy_cutover_snapshot EXCEPT ALL SELECT * FROM legacy_cutover_rows)
 OR EXISTS(SELECT * FROM legacy_cutover_rows EXCEPT ALL SELECT * FROM legacy_cutover_snapshot)
 THEN RAISE EXCEPTION 'existing identity or business history changed'; END IF;
END $$;

CREATE TEMP TABLE legacy_cutover_memberships AS
 SELECT to_jsonb(m) AS row_data FROM public.organization_memberships m;
CREATE TEMP TABLE legacy_cutover_account_fks AS
 SELECT conrelid,conname,pg_get_constraintdef(oid) AS definition,convalidated
 FROM pg_catalog.pg_constraint
 WHERE (conrelid='public.organization_memberships'::regclass AND conname='organization_memberships_user_id_fkey')
    OR (conrelid='workspace_private.account_actors'::regclass AND conname='account_actors_account_id_fkey');

SAVEPOINT before_candidate;
\if :{?canonical_migration_sql}
\i :canonical_migration_sql
\else
\ir fixtures/canonical_workspace_session_candidate.sql
\endif
SELECT pg_temp.assert_legacy_cutover_rows_unchanged();
DO $cutover$ BEGIN
 IF EXISTS(SELECT 1 FROM public.organization_memberships
  WHERE id=(SELECT membership_id FROM workspace_private.candidate_departed_memberships
   WHERE profile_id='bc730000-0000-4000-8000-000000000002'))
 OR NOT EXISTS(SELECT 1 FROM workspace_private.candidate_departed_memberships
  WHERE profile_id='bc730000-0000-4000-8000-000000000002'
   AND account_id='bc730000-0000-4000-8000-000000000002'
   AND organization_id='ac730000-0000-4000-8000-000000000001')
 OR EXISTS(SELECT 1 FROM pg_catalog.pg_constraint
  WHERE conrelid='public.organization_memberships'::regclass
   AND conname='organization_memberships_user_id_fkey' AND NOT convalidated)
 THEN RAISE EXCEPTION 'legacy membership reconciliation or Auth FK validation failed'; END IF;
 IF (SELECT count(*) FROM workspace_private.candidate_cutover_membership_archive)<>1
 OR NOT EXISTS (
  SELECT 1 FROM workspace_private.candidate_cutover_membership_archive a
  JOIN legacy_cutover_memberships m ON m.row_data=a.original_row
  WHERE m.row_data->>'id'=a.membership_id::text
   AND m.row_data->>'user_id'='bc730000-0000-4000-8000-000000000002'
 )
 OR has_table_privilege('anon','workspace_private.candidate_cutover_membership_archive','SELECT')
 OR has_table_privilege('authenticated','workspace_private.candidate_cutover_membership_archive','SELECT')
 OR has_table_privilege('service_role','workspace_private.candidate_cutover_membership_archive','SELECT')
 THEN RAISE EXCEPTION 'cutover archive did not preserve the exact private membership row'; END IF;
END $cutover$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc730000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"bc730000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc730000-0000-4000-8000-000000000001","role":"authenticated"}',true);
DO $$ BEGIN
 IF public.candidate_current_workspace()->>'profile_id' IS DISTINCT FROM 'bc730000-0000-4000-8000-000000000001'
 OR (SELECT count(*) FROM public.sites)<>1
 OR NOT EXISTS(SELECT 1 FROM public.salary_entries WHERE id='fc730000-0000-4000-8000-000000000002' AND amount=2000)
 THEN RAISE EXCEPTION 'legacy owner lost scope or archived payroll after candidate install'; END IF;
END $$;
RESET ROLE;

-- This is a pre-commit rollback, NOT an undo after accepting new writes.
ROLLBACK TO SAVEPOINT before_candidate;
SELECT pg_temp.assert_legacy_cutover_rows_unchanged();
DO $rollback_memberships$ BEGIN
 IF EXISTS(SELECT row_data FROM legacy_cutover_memberships
           EXCEPT ALL SELECT to_jsonb(m) FROM public.organization_memberships m)
 OR EXISTS(SELECT to_jsonb(m) FROM public.organization_memberships m
           EXCEPT ALL SELECT row_data FROM legacy_cutover_memberships)
 THEN RAISE EXCEPTION 'legacy membership rows did not recover exactly'; END IF;

 IF (SELECT count(*) FROM legacy_cutover_account_fks)<>2
 OR EXISTS(
  SELECT 1 FROM legacy_cutover_account_fks before_cutover
  LEFT JOIN pg_catalog.pg_constraint restored
   ON restored.conrelid=before_cutover.conrelid AND restored.conname=before_cutover.conname
  WHERE pg_get_constraintdef(restored.oid) IS DISTINCT FROM before_cutover.definition
     OR restored.convalidated IS DISTINCT FROM before_cutover.convalidated
 ) THEN RAISE EXCEPTION 'legacy account foreign keys did not recover exactly'; END IF;
END $rollback_memberships$;

DO $$ BEGIN
 IF to_regprocedure('public.candidate_runtime_contract()') IS NOT NULL
 OR to_regclass('workspace_private.candidate_session_scopes') IS NOT NULL
 OR to_regclass('workspace_private.candidate_departed_memberships') IS NOT NULL
 OR to_regclass('workspace_private.candidate_cutover_membership_archive') IS NOT NULL
 OR to_regprocedure('public.candidate_leave_joined_workspace(uuid)') IS NOT NULL
 OR to_regprocedure('public.candidate_rejoin_departed_workspace(uuid)') IS NOT NULL
 OR to_regprocedure('workspace_private.candidate_rejoinable_session(uuid,uuid)') IS NOT NULL
 OR to_regprocedure('workspace_private.candidate_after_last_departure(uuid,uuid)') IS NOT NULL
 OR to_regprocedure('public.candidate_export_team_records(uuid)') IS NOT NULL
 OR to_regprocedure('public.candidate_export_attachment_manifest(uuid)') IS NOT NULL
 OR to_regprocedure('workspace_private.candidate_team_export_snapshot(uuid)') IS NOT NULL
 OR NOT has_function_privilege('service_role','public.workspace_provision_actor(uuid,uuid,text,uuid,text)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.workspace_switch_target(uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'legacy schema/authority did not recover'; END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc730000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"bc730000-0000-4000-8000-000000000001","role":"authenticated"}',true);
DO $$ BEGIN
 IF public.current_user_org_id() IS DISTINCT FROM 'ac730000-0000-4000-8000-000000000001'::uuid
 OR (SELECT count(*) FROM public.sites)<>1 THEN RAISE EXCEPTION 'legacy RLS lost after rollback'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
