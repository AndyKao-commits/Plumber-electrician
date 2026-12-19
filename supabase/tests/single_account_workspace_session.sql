-- Existing disposable CI database only. Synthetic Auth sessions stand in for
-- signed claims; no real account/session is created and all changes roll back.
BEGIN;
INSERT INTO public.organizations(id,name) VALUES
('ac190000-0000-4000-8000-000000000001','Single account A'),
('ac190000-0000-4000-8000-000000000002','Single account B'),
('ac190000-0000-4000-8000-000000000003','Single account C');
INSERT INTO auth.users(id,email) VALUES
('bc190000-0000-4000-8000-000000000001','single-a@example.invalid'),
('bc190000-0000-4000-8000-000000000002','single-b@example.invalid');
INSERT INTO public.profiles(id,organization_id,name,role,access_template,account_status) VALUES
('bc190000-0000-4000-8000-000000000001','ac190000-0000-4000-8000-000000000001','Owner A','boss','owner','active'),
('bc190000-0000-4000-8000-000000000002','ac190000-0000-4000-8000-000000000002','Owner B','boss','owner','active');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc190000-0000-4000-8000-000000000002',true);
SELECT set_config('ci.single_invite',public.workspace_create_invite('member')->>'code',true);
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT set_config('ci.single_actor',public.workspace_provision_membership('bc190000-0000-4000-8000-000000000001','bc190000-0000-4000-8000-000000000001',current_setting('ci.single_invite')::uuid,NULL)->>'actor_id',true);
DO $$ BEGIN
 BEGIN PERFORM public.workspace_provision_membership('bc190000-0000-4000-8000-000000000002','bc190000-0000-4000-8000-000000000001',NULL,'Wrong account'); RAISE EXCEPTION 'forged account accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.workspace_provision_membership('bc190000-0000-4000-8000-000000000001','bc190000-0000-4000-8000-000000000001',NULL,'Second owned team'); RAISE EXCEPTION 'second owner accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO auth.sessions(id,user_id,created_at,not_after) VALUES
('cc190000-0000-4000-8000-000000000001','bc190000-0000-4000-8000-000000000001',now(),NULL),
('cc190000-0000-4000-8000-000000000002','bc190000-0000-4000-8000-000000000001',now(),NULL),
('cc190000-0000-4000-8000-000000000003','bc190000-0000-4000-8000-000000000002',now(),NULL),
('cc190000-0000-4000-8000-000000000004','bc190000-0000-4000-8000-000000000001',now()-interval '10 minutes',NULL);
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF public.workspace_bind_fresh_session('bc190000-0000-4000-8000-000000000001','cc190000-0000-4000-8000-000000000002','ac190000-0000-4000-8000-000000000002')->>'actor_id' IS DISTINCT FROM current_setting('ci.single_actor') THEN RAISE EXCEPTION 'wrong actor binding'; END IF;
 BEGIN PERFORM public.workspace_bind_fresh_session('bc190000-0000-4000-8000-000000000001','cc190000-0000-4000-8000-000000000002','ac190000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'session rebound'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN PERFORM public.workspace_bind_fresh_session('bc190000-0000-4000-8000-000000000001','cc190000-0000-4000-8000-000000000003','ac190000-0000-4000-8000-000000000002'); RAISE EXCEPTION 'foreign session accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.workspace_bind_fresh_session('bc190000-0000-4000-8000-000000000001','cc190000-0000-4000-8000-000000000001','ac190000-0000-4000-8000-000000000003'); RAISE EXCEPTION 'unrelated team accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.workspace_bind_fresh_session('bc190000-0000-4000-8000-000000000001','cc190000-0000-4000-8000-000000000004','ac190000-0000-4000-8000-000000000002'); RAISE EXCEPTION 'old session rebound'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc190000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"bc190000-0000-4000-8000-000000000001","session_id":"cc190000-0000-4000-8000-000000000001"}',true);
DO $$ BEGIN
 IF public.workspace_session_actor_id() IS DISTINCT FROM 'bc190000-0000-4000-8000-000000000001'::uuid THEN RAISE EXCEPTION 'wrong primary actor'; END IF;
 IF has_function_privilege('authenticated','public.workspace_bind_fresh_session(uuid,uuid,uuid)','EXECUTE') OR has_function_privilege('authenticated','public.workspace_provision_membership(uuid,uuid,uuid,text)','EXECUTE') OR has_table_privilege('authenticated','workspace_private.session_workspaces','SELECT') OR has_function_privilege('anon','public.workspace_session_actor_id()','EXECUTE') THEN RAISE EXCEPTION 'session scope exposed'; END IF;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"bc190000-0000-4000-8000-000000000001","session_id":"cc190000-0000-4000-8000-000000000002","user_metadata":{"organization_id":"ac190000-0000-4000-8000-000000000003"}}',true);
DO $$ BEGIN
 IF public.workspace_session_actor_id() IS DISTINCT FROM current_setting('ci.single_actor')::uuid OR auth.uid() IS DISTINCT FROM 'bc190000-0000-4000-8000-000000000001'::uuid THEN RAISE EXCEPTION 'one account two actors failed'; END IF;
END $$;
SELECT set_config('request.jwt.claims','{"session_id":"cc190000-0000-4000-8000-000000000003"}',true);
DO $$ BEGIN IF public.workspace_session_actor_id() IS NOT NULL THEN RAISE EXCEPTION 'foreign session scope leaked'; END IF; END $$;
SELECT set_config('request.jwt.claims','{"session_id":"not-a-uuid"}',true);
DO $$ BEGIN IF public.workspace_session_actor_id() IS NOT NULL THEN RAISE EXCEPTION 'invalid session scope accepted'; END IF; END $$;
RESET ROLE;
UPDATE public.profiles SET account_status='disabled' WHERE id=current_setting('ci.single_actor')::uuid;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"session_id":"cc190000-0000-4000-8000-000000000002"}',true);
DO $$ BEGIN IF public.workspace_session_actor_id() IS NOT NULL THEN RAISE EXCEPTION 'disabled membership fell back to primary'; END IF; END $$;
SELECT set_config('request.jwt.claims','{"session_id":"cc190000-0000-4000-8000-000000000001"}',true);
DO $$ BEGIN IF public.workspace_session_actor_id() IS DISTINCT FROM 'bc190000-0000-4000-8000-000000000001'::uuid THEN RAISE EXCEPTION 'disabling B affected A'; END IF; END $$;
RESET ROLE;
DELETE FROM auth.sessions WHERE id='cc190000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$ BEGIN IF public.workspace_session_actor_id() IS NOT NULL THEN RAISE EXCEPTION 'revoked session retained access'; END IF; END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM auth.users WHERE id=current_setting('ci.single_actor')::uuid) THEN RAISE EXCEPTION 'second Auth identity created'; END IF;
END $$;
ROLLBACK;
