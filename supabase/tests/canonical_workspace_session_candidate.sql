-- CI-only proof. No production data, migration or runtime feature change.
BEGIN;
-- Fail explicitly if CI bootstrap has not provided the relevant Auth catalog.
DO $$ BEGIN
 IF to_regclass('auth.sessions') IS NULL OR to_regclass('auth.mfa_factors') IS NULL OR to_regprocedure('auth.jwt()') IS NULL
 OR has_table_privilege('authenticated','auth.mfa_factors','SELECT') OR has_table_privilege('anon','auth.mfa_factors','SELECT') OR has_table_privilege('service_role','auth.mfa_factors','UPDATE')
 OR has_table_privilege('authenticated','auth.sessions','SELECT')
 OR has_table_privilege('anon','auth.sessions','SELECT')
 OR has_table_privilege('service_role','auth.sessions','UPDATE') THEN RAISE EXCEPTION 'invalid isolated Auth fixture'; END IF;
END $$;
\ir fixtures/canonical_workspace_session_candidate.sql
\ir ../release/20261228184723_request_scoped_workspace.sql
DO $$ BEGIN
 IF has_function_privilege('authenticated','public.candidate_runtime_contract()','EXECUTE')
 OR has_function_privilege('anon','public.candidate_runtime_contract()','EXECUTE')
 OR NOT has_function_privilege('service_role','public.candidate_runtime_contract()','EXECUTE')
 OR has_function_privilege('service_role','public.workspace_prepare_actor(uuid,uuid,text)','EXECUTE')
 OR has_function_privilege('service_role','public.workspace_provision_actor(uuid,uuid,text,uuid,text)','EXECUTE')
 OR has_function_privilege('service_role','public.workspace_switch_target(uuid,uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.r2_reserve_media(uuid,uuid,uuid,uuid,text,bigint,text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'candidate runtime or legacy authority mismatch'; END IF;
END $$;
INSERT INTO public.organizations(id,name) VALUES
 ('ac720000-0000-4000-8000-000000000001','CI canonical A'),
 ('ac720000-0000-4000-8000-000000000002','CI canonical B'),
 ('ac720000-0000-4000-8000-000000000003','CI canonical C');
INSERT INTO auth.users(id,email) VALUES
 ('bc720000-0000-4000-8000-000000000001','ci-canonical-a@example.invalid'),
 ('bc720000-0000-4000-8000-000000000002','ci-canonical-b@example.invalid');
INSERT INTO public.profiles(id,organization_id,name,role,access_template,account_status) VALUES
 ('bc720000-0000-4000-8000-000000000001','ac720000-0000-4000-8000-000000000001','CI person A','boss','owner','active'),
 ('bc720000-0000-4000-8000-000000000002','ac720000-0000-4000-8000-000000000002','CI owner B','boss','owner','active');
INSERT INTO workspace_private.platform_operators(actor_id) VALUES ('bc720000-0000-4000-8000-000000000001');
INSERT INTO public.sites(id,organization_id,name) VALUES
 ('cc720000-0000-4000-8000-000000000001','ac720000-0000-4000-8000-000000000001','CI A site'),
 ('cc720000-0000-4000-8000-000000000002','ac720000-0000-4000-8000-000000000002','CI B site'),
 ('cc720000-0000-4000-8000-000000000003','ac720000-0000-4000-8000-000000000003','CI C site');
INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES
 ('dc720000-0000-4000-8000-000000000001','bc720000-0000-4000-8000-000000000001',now(),now()),
 ('dc720000-0000-4000-8000-000000000002','bc720000-0000-4000-8000-000000000001',now(),now()),
 ('dc720000-0000-4000-8000-000000000003','bc720000-0000-4000-8000-000000000002',now(),now()),
 ('dc720000-0000-4000-8000-000000000004','bc720000-0000-4000-8000-000000000001',now(),now()),
 ('dc720000-0000-4000-8000-000000000005','bc720000-0000-4000-8000-000000000001',now(),now());
UPDATE auth.sessions SET not_after=now()-interval '1 minute' WHERE id='dc720000-0000-4000-8000-000000000004';
-- Use the candidate provisioning RPC rather than seeding a second profile.
INSERT INTO workspace_private.invites(code,organization_id,invited_by,role) VALUES
 ('ec720000-0000-4000-8000-000000000001','ac720000-0000-4000-8000-000000000002','bc720000-0000-4000-8000-000000000002','member');
SET LOCAL ROLE service_role;
SELECT set_config('ci.canonical_b_profile',public.candidate_provision_workspace('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','ec720000-0000-4000-8000-000000000001',NULL)->>'profile_id',true);
DO $$ BEGIN
 BEGIN PERFORM public.candidate_provision_workspace('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','ec720000-0000-4000-8000-000000000001',NULL); RAISE EXCEPTION 'invite reused'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.candidate_provision_workspace('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001',NULL,'Second own team'); RAISE EXCEPTION 'second owned team'; EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM auth.users WHERE id=current_setting('ci.canonical_b_profile')::uuid)
 OR (SELECT count(*) FROM public.organization_memberships WHERE user_id='bc720000-0000-4000-8000-000000000001')<>2 THEN RAISE EXCEPTION 'not one canonical account'; END IF;
 IF has_function_privilege('authenticated','public.candidate_bind_workspace_session(uuid,uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege('anon','public.candidate_bind_workspace_session(uuid,uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege('authenticated','public.candidate_resolve_workspace(uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege('anon','public.candidate_resolve_workspace(uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege('anon','public.candidate_login_fallback_target()','EXECUTE')
 OR has_function_privilege('service_role','public.candidate_login_fallback_target()','EXECUTE')
 OR has_function_privilege('authenticated','public.candidate_provision_workspace(uuid,uuid,uuid,text)','EXECUTE')
 OR has_function_privilege('anon','public.candidate_provision_my_workspace(uuid,text)','EXECUTE')
 OR has_function_privilege('service_role','public.candidate_provision_my_workspace(uuid,text)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.candidate_provision_my_workspace(uuid,text)','EXECUTE')
 OR has_function_privilege('anon','public.candidate_leave_joined_workspace(uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.candidate_leave_joined_workspace(uuid)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.candidate_leave_joined_workspace(uuid)','EXECUTE')
 OR has_table_privilege('authenticated','workspace_private.candidate_departed_memberships','SELECT')
 OR has_function_privilege('anon','public.candidate_set_member_status(uuid,text)','EXECUTE')
 OR has_function_privilege('service_role','public.candidate_set_member_status(uuid,text)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.candidate_set_member_status(uuid,text)','EXECUTE')
 OR has_function_privilege('authenticated','public.admin_purge_member_profile(uuid,text)','EXECUTE')
 OR has_function_privilege('anon','public.candidate_register_new_member(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text)','EXECUTE')
 OR has_function_privilege('authenticated','public.candidate_register_new_member(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.candidate_register_new_member(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text)','EXECUTE')
 OR has_function_privilege('anon','public.candidate_member_opening_status(uuid,uuid,text,uuid,uuid,uuid,text,text)','EXECUTE')
 OR has_function_privilege('authenticated','public.candidate_member_opening_status(uuid,uuid,text,uuid,uuid,uuid,text,text)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.candidate_member_opening_status(uuid,uuid,text,uuid,uuid,uuid,text,text)','EXECUTE')
 OR has_function_privilege('anon','public.candidate_liff_scope(uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.candidate_liff_scope(uuid)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.candidate_liff_scope(uuid)','EXECUTE')
 OR has_table_privilege('authenticated','workspace_private.candidate_line_contexts','SELECT')
 OR has_table_privilege('authenticated','workspace_private.candidate_session_scopes','SELECT')
 OR has_table_privilege('service_role','workspace_private.candidate_session_scopes','UPDATE') THEN RAISE EXCEPTION 'scope authority exposed'; END IF;
END $$;
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF public.candidate_resolve_workspace('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','ac720000-0000-4000-8000-000000000002')->>'profile_id' IS DISTINCT FROM current_setting('ci.canonical_b_profile')
 OR public.candidate_resolve_workspace('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001',NULL)->>'profile_id' IS DISTINCT FROM 'bc720000-0000-4000-8000-000000000001'
 OR public.candidate_resolve_workspace('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','ac720000-0000-4000-8000-000000000003') IS NOT NULL
 OR public.candidate_resolve_workspace('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000003',NULL) IS NOT NULL
 OR public.candidate_resolve_workspace('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000004',NULL) IS NOT NULL
 THEN RAISE EXCEPTION 'candidate preflight authorization failed'; END IF;
 IF public.candidate_bind_workspace_session('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000002','ac720000-0000-4000-8000-000000000002')
 IS DISTINCT FROM current_setting('ci.canonical_b_profile')::uuid THEN RAISE EXCEPTION 'wrong B profile'; END IF;
 BEGIN PERFORM public.candidate_bind_workspace_session('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000002','ac720000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'session rebound'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN PERFORM public.candidate_bind_workspace_session('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000003','ac720000-0000-4000-8000-000000000002'); RAISE EXCEPTION 'foreign session accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.candidate_bind_workspace_session('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000005','ac720000-0000-4000-8000-000000000003'); RAISE EXCEPTION 'unrelated team accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.candidate_bind_workspace_session('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000004','ac720000-0000-4000-8000-000000000002'); RAISE EXCEPTION 'expired session bound'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.candidate_bind_workspace_session('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000004','dc720000-0000-4000-8000-000000000005','ac720000-0000-4000-8000-000000000002'); RAISE EXCEPTION 'expired source accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.candidate_bind_workspace_session('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','ac720000-0000-4000-8000-000000000002'); RAISE EXCEPTION 'source session reused'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000001","role":"authenticated"}',true);
-- A team selection changes only this individual request, never the Auth row.
DO $$
BEGIN
 PERFORM set_config('request.headers','{"x-client-info":"eg-workspace/ac720000-0000-4000-8000-000000000002"}',true);
 IF (public.candidate_current_workspace()->>'profile_id') IS DISTINCT FROM current_setting('ci.canonical_b_profile')
 OR (SELECT array_agg(name) FROM public.sites) IS DISTINCT FROM ARRAY['CI B site']::text[]
 THEN RAISE EXCEPTION 'active membership must select only its own team'; END IF;
 PERFORM set_config('request.headers','{"x-client-info":"eg-workspace/ac720000-0000-4000-8000-000000000003"}',true);
 IF public.candidate_current_workspace() IS NOT NULL OR EXISTS(SELECT 1 FROM public.sites)
 THEN RAISE EXCEPTION 'nonmember selector received a scope'; END IF;
 PERFORM set_config('request.headers','{"x-client-info":"eg-workspace/invalid"}',true);
 IF public.candidate_current_workspace() IS NOT NULL OR EXISTS(SELECT 1 FROM public.sites)
 THEN RAISE EXCEPTION 'malformed selector fell back to default scope'; END IF;
 PERFORM set_config('request.headers','{}',true);
 IF (public.candidate_current_workspace()->>'organization_id') IS DISTINCT FROM 'ac720000-0000-4000-8000-000000000001'
 THEN RAISE EXCEPTION 'another request lost its original team'; END IF;
END $$;
DO $$ BEGIN
 IF public.current_user_org_id() IS DISTINCT FROM 'ac720000-0000-4000-8000-000000000001'::uuid
 OR NOT public.current_user_is_boss_like() OR NOT public.workspace_platform_operator()
 OR (SELECT count(*) FROM public.sites)<>1 THEN RAISE EXCEPTION 'A session not isolated'; END IF;
END $$;
SELECT set_config('ci.canonical_shift_a',(public.clock_in_with_address_atomic(25.03,121.51,'CI A','CI address A')).id::text,true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000002","role":"authenticated","user_metadata":{"organization_id":"ac720000-0000-4000-8000-000000000001","role":"owner"}}',true);
DO $$ BEGIN
 IF auth.uid() IS DISTINCT FROM 'bc720000-0000-4000-8000-000000000001'::uuid
 OR workspace_private.candidate_current_profile() IS DISTINCT FROM current_setting('ci.canonical_b_profile')::uuid
 OR public.current_user_org_id() IS DISTINCT FROM 'ac720000-0000-4000-8000-000000000002'::uuid
 OR public.current_user_role() IS DISTINCT FROM 'member' OR public.current_user_is_boss_like() OR public.workspace_platform_operator()
 OR (SELECT count(*) FROM public.sites)<>1 OR EXISTS(SELECT 1 FROM public.sites WHERE organization_id<>'ac720000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'B session leaked A authority'; END IF;
 IF EXISTS(SELECT 1 FROM public.attendance WHERE id=current_setting('ci.canonical_shift_a')::uuid) THEN RAISE EXCEPTION 'A shift leaked'; END IF;
END $$;
SELECT set_config('ci.canonical_shift_b',(public.clock_in_with_address_atomic(25.04,121.52,'CI B','CI address B')).id::text,true);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.attendance WHERE id=current_setting('ci.canonical_shift_b')::uuid AND user_id=current_setting('ci.canonical_b_profile')::uuid)
 OR NOT EXISTS(SELECT 1 FROM public.location_checkins WHERE attendance_id=current_setting('ci.canonical_shift_b')::uuid AND user_id=current_setting('ci.canonical_b_profile')::uuid) THEN RAISE EXCEPTION 'B business actor incorrect'; END IF;
END $$;
\ir fixtures/canonical_business_domains.sql
\ir fixtures/canonical_media_domains.sql
\ir fixtures/canonical_quote_billing.sql
-- A second tab with the same auth.uid() retains its original scope.
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000001"}',true);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.attendance WHERE id=current_setting('ci.canonical_shift_a')::uuid)
 OR EXISTS(SELECT 1 FROM public.attendance WHERE id=current_setting('ci.canonical_shift_b')::uuid) THEN RAISE EXCEPTION 'A tab re-scoped'; END IF;
END $$;
-- Foreign/malformed/absent sessions must not fall back to the original team.
DO $$ DECLARE sid text; BEGIN
 FOREACH sid IN ARRAY ARRAY['dc720000-0000-4000-8000-000000000003','dc720000-0000-4000-8000-000000000004','invalid','dc720000-0000-4000-8000-000000000099',''] LOOP
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',auth.uid(),'aal','aal1','session_id',sid)::text,true);
  IF public.current_user_org_id() IS NOT NULL OR EXISTS(SELECT 1 FROM public.sites) THEN RAISE EXCEPTION 'invalid session fell back'; END IF;
 END LOOP;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',auth.uid(),'aal','aal1','user_metadata',jsonb_build_object('session_id','dc720000-0000-4000-8000-000000000001'))::text,true);
 IF public.current_user_org_id() IS NOT NULL OR EXISTS(SELECT 1 FROM public.sites) THEN RAISE EXCEPTION 'metadata session forged'; END IF;
END $$;
RESET ROLE;
-- The primary team cannot lock a person out of their other active team.
UPDATE public.profiles SET account_status='disabled' WHERE id='bc720000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF public.candidate_resolve_workspace('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001',NULL)->>'profile_id' IS DISTINCT FROM current_setting('ci.canonical_b_profile')
 OR public.candidate_resolve_workspace('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','ac720000-0000-4000-8000-000000000001') IS NOT NULL
 THEN RAISE EXCEPTION 'disabled original team prevented active second team or remained visible'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000001"}',true);
DO $$ BEGIN
 IF public.candidate_login_fallback_target() IS DISTINCT FROM 'ac720000-0000-4000-8000-000000000002'::uuid
 OR public.current_user_org_id() IS NOT NULL OR EXISTS(SELECT 1 FROM public.sites)
 THEN RAISE EXCEPTION 'fresh disabled home fallback was missing or granted scope'; END IF;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000002"}',true);
DO $$ BEGIN
 IF public.candidate_login_fallback_target() IS NOT NULL THEN RAISE EXCEPTION 'bound session fallback exposed'; END IF;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal2","session_id":"dc720000-0000-4000-8000-000000000001"}',true);
DO $$ BEGIN
 IF public.candidate_login_fallback_target() IS NOT NULL THEN RAISE EXCEPTION 'false AAL fallback exposed'; END IF;
END $$;
RESET ROLE;
UPDATE public.profiles SET account_status='disabled' WHERE id=current_setting('ci.canonical_b_profile')::uuid;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000001"}',true);
DO $$ BEGIN
 IF public.candidate_login_fallback_target() IS NOT NULL THEN RAISE EXCEPTION 'all-disabled fallback exposed'; END IF;
END $$;
RESET ROLE;
UPDATE public.profiles SET account_status='active' WHERE id='bc720000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF public.candidate_login_fallback_target() IS NOT NULL THEN RAISE EXCEPTION 'active home fallback exposed'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF public.candidate_resolve_workspace('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000002',NULL) IS NOT NULL
 OR public.candidate_resolve_workspace('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','ac720000-0000-4000-8000-000000000002') IS NOT NULL
 THEN RAISE EXCEPTION 'disabled scope preflight accepted'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000002"}',true);
DO $$ BEGIN
 IF public.current_user_org_id() IS NOT NULL OR EXISTS(SELECT 1 FROM public.sites) OR public.current_user_is_boss_like() THEN RAISE EXCEPTION 'disabled membership fell back'; END IF;
END $$;
RESET ROLE;
UPDATE public.profiles SET account_status='active' WHERE id=current_setting('ci.canonical_b_profile')::uuid;
DELETE FROM auth.sessions WHERE id='dc720000-0000-4000-8000-000000000002';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF public.current_user_org_id() IS NOT NULL OR EXISTS(SELECT 1 FROM public.sites) THEN RAISE EXCEPTION 'revoked auth session still authorized'; END IF;
END $$;
RESET ROLE;
-- A new verified factor invalidates already bound and unbound AAL1 access.
INSERT INTO auth.mfa_factors(id,user_id,status,factor_type) VALUES
 ('fc720000-0000-4000-8000-000000000001','bc720000-0000-4000-8000-000000000001','verified','totp');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000001"}',true);
DO $$ BEGIN
 IF public.current_user_org_id() IS NOT NULL OR EXISTS(SELECT 1 FROM public.sites) THEN RAISE EXCEPTION 'verified MFA did not revoke AAL1 business access'; END IF;
 BEGIN PERFORM public.candidate_provision_my_workspace(NULL,'MFA bypass'); RAISE EXCEPTION 'AAL1 provisioning bypass'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.workspace_create_invite('member'); RAISE EXCEPTION 'AAL1 invite bypass'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF public.candidate_resolve_workspace('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001',NULL) IS NOT NULL THEN RAISE EXCEPTION 'AAL1 source preflight succeeded after MFA'; END IF;
 BEGIN PERFORM public.candidate_bind_workspace_session('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000005','ac720000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'AAL1 service bind succeeded after MFA'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE auth.sessions SET aal='aal2',factor_id='fc720000-0000-4000-8000-000000000001' WHERE id='dc720000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF public.current_user_org_id() IS NOT NULL OR EXISTS(SELECT 1 FROM public.sites) THEN RAISE EXCEPTION 'old AAL1 claim used upgraded session'; END IF;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal2","session_id":"dc720000-0000-4000-8000-000000000001"}',true);
DO $$ BEGIN
 IF public.current_user_org_id() IS DISTINCT FROM 'ac720000-0000-4000-8000-000000000001'::uuid OR (SELECT count(*) FROM public.sites)<>1 THEN RAISE EXCEPTION 'verified AAL2 denied or scope leaked'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ BEGIN
 BEGIN PERFORM public.candidate_bind_workspace_session('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000005','ac720000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'AAL2 source downgraded'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE auth.sessions SET aal='aal2',factor_id='fc720000-0000-4000-8000-000000000001' WHERE id='dc720000-0000-4000-8000-000000000005';
SET LOCAL ROLE service_role;
SELECT public.candidate_bind_workspace_session('bc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000001','dc720000-0000-4000-8000-000000000005','ac720000-0000-4000-8000-000000000001');
RESET ROLE;
DELETE FROM auth.mfa_factors WHERE id='fc720000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF public.current_user_org_id() IS NOT NULL OR EXISTS(SELECT 1 FROM public.sites) THEN RAISE EXCEPTION 'removed factor retained AAL2 access'; END IF;
END $$;
RESET ROLE;
-- Candidate LINE request expiry is tested using synthetic CI time only.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000003"}',true);
DO $$ BEGIN
 PERFORM set_config('ci.line_expiry_code',public.candidate_line_binding_start()->>'code',true);
END $$;
RESET ROLE;
UPDATE workspace_private.candidate_line_bind_requests SET expires_at=clock_timestamp()-interval '1 second'
 WHERE account_id='bc720000-0000-4000-8000-000000000002';
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF public.candidate_line_binding_claim(current_setting('ci.line_expiry_code'),'U'||repeat('a',32),(extract(epoch from clock_timestamp())*1000)::bigint) IS NOT NULL
 THEN RAISE EXCEPTION 'expired LINE challenge accepted'; END IF;
END $$;
RESET ROLE;
-- B's existing owner accepts D's secondary owner invitation without a new
-- Auth identity or an automatic change of the current workspace.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000003"}',true);
SELECT set_config('ci.b_d_profile',public.candidate_provision_my_workspace(current_setting('ci.d_invite')::uuid,NULL)->>'profile_id',true);
DO $$ BEGIN
 IF public.current_user_org_id() IS DISTINCT FROM 'ac720000-0000-4000-8000-000000000002'::uuid
 THEN RAISE EXCEPTION 'join re-scoped existing owner session'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM auth.users WHERE id=current_setting('ci.b_d_profile')::uuid)
 OR NOT EXISTS(SELECT 1 FROM workspace_private.invites WHERE code=current_setting('ci.d_invite')::uuid AND consumed_at IS NOT NULL)
 OR NOT EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id='bc720000-0000-4000-8000-000000000002'
  AND organization_id=current_setting('ci.canonical_d_org')::uuid AND relationship='member' AND role='admin')
 OR NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE organization_id=current_setting('ci.canonical_d_org')::uuid
  AND actor_id=current_setting('ci.b_d_profile')::uuid AND action='workspace.join')
 THEN RAISE EXCEPTION 'secondary owner invitation consumption or audit incorrect'; END IF;
END $$;
-- D owner is not its canonical root. Status changes must affect only D's
-- member profile and preserve both the Auth account and B owner's history.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000003","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000007"}',true);
DO $$ BEGIN
 IF (public.candidate_set_member_status(current_setting('ci.b_d_profile')::uuid,'disabled')).account_status IS DISTINCT FROM 'disabled'
 THEN RAISE EXCEPTION 'D owner cannot suspend secondary profile'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE organization_id=current_setting('ci.canonical_d_org')::uuid
  AND actor_id=current_setting('ci.canonical_d_profile')::uuid AND action='permission.update' AND target_id=current_setting('ci.b_d_profile'))
 THEN RAISE EXCEPTION 'D status audit wrong actor'; END IF;
 PERFORM public.candidate_set_member_status(current_setting('ci.b_d_profile')::uuid,'active');
 -- Own profile edits must also use D's scoped actor, not the A member root.
 UPDATE public.profiles SET nickname='CI D nickname' WHERE id=current_setting('ci.canonical_d_profile')::uuid;
 IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE actor_id=current_setting('ci.canonical_d_profile')::uuid
  AND action='permission.update' AND target_id=current_setting('ci.canonical_d_profile'))
 THEN RAISE EXCEPTION 'D profile audit wrong actor'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id='bc720000-0000-4000-8000-000000000002' AND account_status='active')
 OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id='bc720000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'D changed B root identity'; END IF;
END $$;
-- Departure tests: exact membership, owner-only source, historical actor,
-- rejoin via fresh invitation, and a bound session cannot resurrect.
SELECT set_config('ci.departure_b_d_id',id::text,true) FROM public.organization_memberships
 WHERE user_id='bc720000-0000-4000-8000-000000000002' AND organization_id=current_setting('ci.canonical_d_org')::uuid;
SELECT set_config('ci.departure_d_a_id',id::text,true) FROM public.organization_memberships
 WHERE user_id='bc720000-0000-4000-8000-000000000003' AND relationship='member';
SELECT set_config('ci.departure_b_owner_id',id::text,true) FROM public.organization_memberships
 WHERE user_id='bc720000-0000-4000-8000-000000000002' AND relationship='owner';
INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES
 ('dc720000-0000-4000-8000-000000000008','bc720000-0000-4000-8000-000000000002',now(),now()),
 ('dc720000-0000-4000-8000-000000000009','bc720000-0000-4000-8000-000000000003',now(),now());
SET LOCAL ROLE service_role;
SELECT public.candidate_bind_workspace_session('bc720000-0000-4000-8000-000000000002','dc720000-0000-4000-8000-000000000003','dc720000-0000-4000-8000-000000000008',current_setting('ci.canonical_d_org')::uuid);
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000008"}',true);
DO $$ BEGIN
 BEGIN PERFORM public.candidate_leave_joined_workspace(current_setting('ci.departure_b_d_id')::uuid); RAISE EXCEPTION 'member scope departure accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('ci.departure_shift',(public.clock_in_with_address_atomic(25.04,121.52,'CI D','CI departure address')).id::text,true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000003"}',true);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.list_my_workspaces()) AS item(value) WHERE item.value->>'membership_id'=current_setting('ci.departure_b_d_id'))
 THEN RAISE EXCEPTION 'departure instance missing from own list'; END IF;
 BEGIN PERFORM public.candidate_leave_joined_workspace(current_setting('ci.departure_d_a_id')::uuid); RAISE EXCEPTION 'foreign departure accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.candidate_leave_joined_workspace(current_setting('ci.departure_b_owner_id')::uuid); RAISE EXCEPTION 'owner departure accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.candidate_leave_joined_workspace(current_setting('ci.departure_b_d_id')::uuid); RAISE EXCEPTION 'open shift departure accepted'; EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $$;
RESET ROLE;
UPDATE public.attendance SET status='clocked_out',clock_out_at=now() WHERE id=current_setting('ci.departure_shift')::uuid;
INSERT INTO r2_private.media_objects(id,organization_id,actor_id,purpose,object_key,content_type,byte_size,sha256,state)
 SELECT 'f6720000-0000-4000-8000-000000000001',current_setting('ci.canonical_d_org')::uuid,current_setting('ci.b_d_profile')::uuid,
 'receipt',current_setting('ci.canonical_d_org')||'/'||current_setting('ci.b_d_profile')||'/r2/f6720000-0000-4000-8000-000000000001',
 'image/jpeg',100,repeat('a',64),'reserved';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.candidate_leave_joined_workspace(current_setting('ci.departure_b_d_id')::uuid); RAISE EXCEPTION 'pending media departure accepted'; EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $$;
RESET ROLE;
UPDATE r2_private.media_objects SET state='stored' WHERE id='f6720000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF public.candidate_leave_joined_workspace(current_setting('ci.departure_b_d_id')::uuid) IS DISTINCT FROM current_setting('ci.canonical_d_org')::uuid
 OR public.current_user_org_id() IS DISTINCT FROM 'ac720000-0000-4000-8000-000000000002'::uuid
 THEN RAISE EXCEPTION 'departure changed current team'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.attendance WHERE id=current_setting('ci.departure_shift')::uuid AND user_id=current_setting('ci.b_d_profile')::uuid AND status='clocked_out')
 OR NOT EXISTS(SELECT 1 FROM r2_private.media_objects WHERE id='f6720000-0000-4000-8000-000000000001' AND actor_id=current_setting('ci.b_d_profile')::uuid AND state='stored' AND byte_size=100)
 OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=current_setting('ci.b_d_profile')::uuid AND account_status='disabled')
 OR NOT EXISTS(SELECT 1 FROM workspace_private.candidate_departed_memberships WHERE membership_id=current_setting('ci.departure_b_d_id')::uuid AND profile_id=current_setting('ci.b_d_profile')::uuid)
 OR EXISTS(SELECT 1 FROM public.organization_memberships WHERE id=current_setting('ci.departure_b_d_id')::uuid)
 OR NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE organization_id=current_setting('ci.canonical_d_org')::uuid AND actor_id=current_setting('ci.b_d_profile')::uuid AND action='workspace.leave')
 OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id='bc720000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'departure history/slot/identity incorrect'; END IF;
 BEGIN UPDATE public.profiles SET account_status='active' WHERE id=current_setting('ci.b_d_profile')::uuid; RAISE EXCEPTION 'departed actor reactivated'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000008"}',true);
DO $$ BEGIN
 IF public.current_user_org_id() IS NOT NULL OR EXISTS(SELECT 1 FROM public.sites) THEN RAISE EXCEPTION 'departed tab retains access'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000003","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000007"}',true);
SELECT set_config('ci.departure_reinvite',public.workspace_create_invite('member')->>'code',true);
-- D leaves original A membership while remaining D owner.
SELECT public.candidate_leave_joined_workspace(current_setting('ci.departure_d_a_id')::uuid);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000003","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000009"}',true);
DO $$ BEGIN
 IF public.current_user_org_id() IS NOT NULL OR public.candidate_login_fallback_target() IS DISTINCT FROM current_setting('ci.canonical_d_org')::uuid
 THEN RAISE EXCEPTION 'departed root cannot recover remaining team'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000003"}',true);
SELECT set_config('ci.departure_new_profile',public.candidate_provision_my_workspace(current_setting('ci.departure_reinvite')::uuid,NULL)->>'profile_id',true);
DO $$ BEGIN
 IF current_setting('ci.departure_new_profile')=current_setting('ci.b_d_profile') THEN RAISE EXCEPTION 'old actor reused'; END IF;
 BEGIN PERFORM public.candidate_leave_joined_workspace(current_setting('ci.departure_b_d_id')::uuid); RAISE EXCEPTION 'stale membership departure accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000008"}',true);
DO $$ BEGIN
 IF public.current_user_org_id() IS NOT NULL OR EXISTS(SELECT 1 FROM public.sites) THEN RAISE EXCEPTION 'old tab revived after rejoin'; END IF;
END $$;
RESET ROLE;
\ir fixtures/canonical_team_export_acceptance.sql
\ir fixtures/canonical_sole_departure_acceptance.sql
\ir fixtures/canonical_workspace_closure_acceptance.sql
ROLLBACK;
