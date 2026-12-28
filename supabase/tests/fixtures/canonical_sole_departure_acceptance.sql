-- Last joined team: no additional Auth identity, old sessions permanently
-- blocked, new invitation only after fresh verified login.
INSERT INTO auth.users(id,email) VALUES
 ('bc720000-0000-4000-8000-000000000011','ci-sole-departure@example.invalid');
INSERT INTO public.profiles(id,organization_id,name,role,access_template,account_status,must_change_password) VALUES
 ('bc720000-0000-4000-8000-000000000011','ac720000-0000-4000-8000-000000000002','CI sole member','employee','member','active',false);
INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES
 ('dc720000-0000-4000-8000-000000000011','bc720000-0000-4000-8000-000000000011',now(),now()),
 ('dc720000-0000-4000-8000-000000000012','bc720000-0000-4000-8000-000000000011',now(),now());
SELECT set_config('ci.sole_membership',(SELECT id::text FROM public.organization_memberships WHERE user_id='bc720000-0000-4000-8000-000000000011'),true);
INSERT INTO workspace_private.invites(code,organization_id,invited_by,role) VALUES
 ('ec720000-0000-4000-8000-000000000011','ac720000-0000-4000-8000-000000000002','bc720000-0000-4000-8000-000000000002','member');
DO $$ BEGIN
 IF has_function_privilege('anon','public.candidate_rejoin_departed_workspace(uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.candidate_rejoin_departed_workspace(uuid)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.candidate_rejoin_departed_workspace(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'reentry grant mismatch'; END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000011',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000011","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000011"}',true);
DO $$ BEGIN
 BEGIN PERFORM public.candidate_rejoin_departed_workspace('ec720000-0000-4000-8000-000000000011'); RAISE EXCEPTION 'active user used rejoin'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.candidate_leave_joined_workspace(current_setting('ci.departure_b_owner_id')::uuid); RAISE EXCEPTION 'foreign membership departure'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF public.candidate_leave_joined_workspace(current_setting('ci.sole_membership')::uuid)
  IS DISTINCT FROM 'ac720000-0000-4000-8000-000000000002'::uuid THEN RAISE EXCEPTION 'sole departure failed'; END IF;
END $$;
DO $$ BEGIN
 IF public.current_user_org_id() IS NOT NULL OR EXISTS(SELECT 1 FROM public.sites) THEN RAISE EXCEPTION 'sole departed access'; END IF;
 BEGIN PERFORM public.candidate_provision_my_workspace(NULL,'Unexpected team'); RAISE EXCEPTION 'departed user created team'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.candidate_rejoin_departed_workspace('ec720000-0000-4000-8000-000000000011'); RAISE EXCEPTION 'old session rejoined'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES
 ('dc720000-0000-4000-8000-000000000013','bc720000-0000-4000-8000-000000000011',clock_timestamp(),clock_timestamp()),
 ('dc720000-0000-4000-8000-000000000014','bc720000-0000-4000-8000-000000000011',clock_timestamp(),clock_timestamp());
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000011","aal":"aal2","session_id":"dc720000-0000-4000-8000-000000000013"}',true);
DO $$ BEGIN
 BEGIN PERFORM public.candidate_rejoin_departed_workspace('ec720000-0000-4000-8000-000000000011'); RAISE EXCEPTION 'AAL mismatch rejoined'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000011","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000013"}',true);
SELECT set_config('ci.sole_new_profile',public.candidate_rejoin_departed_workspace('ec720000-0000-4000-8000-000000000011')->>'profile_id',true);
DO $$ BEGIN
 IF public.current_user_org_id() IS NOT NULL OR EXISTS(SELECT 1 FROM public.sites) THEN RAISE EXCEPTION 'rejoin bypassed explicit handoff'; END IF;
 BEGIN PERFORM public.candidate_rejoin_departed_workspace('ec720000-0000-4000-8000-000000000011'); RAISE EXCEPTION 'invite reused'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF public.candidate_resolve_workspace('bc720000-0000-4000-8000-000000000011','dc720000-0000-4000-8000-000000000012',NULL) IS NOT NULL THEN RAISE EXCEPTION 'old unbound session can resolve'; END IF;
 BEGIN PERFORM public.candidate_bind_workspace_session('bc720000-0000-4000-8000-000000000011','dc720000-0000-4000-8000-000000000012','dc720000-0000-4000-8000-000000000014','ac720000-0000-4000-8000-000000000002'); RAISE EXCEPTION 'old unbound session can bind'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT public.candidate_bind_workspace_session('bc720000-0000-4000-8000-000000000011','dc720000-0000-4000-8000-000000000013','dc720000-0000-4000-8000-000000000014','ac720000-0000-4000-8000-000000000002');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000011","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000014"}',true);
DO $$ BEGIN
 IF public.candidate_current_workspace()->>'profile_id' IS DISTINCT FROM current_setting('ci.sole_new_profile')
 OR public.current_user_org_id() IS DISTINCT FROM 'ac720000-0000-4000-8000-000000000002'::uuid
 THEN RAISE EXCEPTION 'fresh sole rejoin scope incorrect'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF current_setting('ci.sole_new_profile')='bc720000-0000-4000-8000-000000000011'
 OR EXISTS(SELECT 1 FROM auth.users WHERE id=current_setting('ci.sole_new_profile')::uuid)
 OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id='bc720000-0000-4000-8000-000000000011' AND account_status='disabled')
 OR NOT EXISTS(SELECT 1 FROM workspace_private.candidate_departed_memberships WHERE membership_id=current_setting('ci.sole_membership')::uuid AND last_membership)
 OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id='bc720000-0000-4000-8000-000000000011')
 OR (SELECT count(*) FROM public.organization_memberships WHERE user_id='bc720000-0000-4000-8000-000000000011')<>1
 THEN RAISE EXCEPTION 'sole departure identity/history/slot incorrect'; END IF;
END $$;
