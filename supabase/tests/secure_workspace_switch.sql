-- Disposable CI database only; synthetic subjects, no production credentials.
BEGIN;
INSERT INTO public.organizations(id,name) VALUES
('aa190000-0000-4000-8000-000000000001','Team A'),
('aa190000-0000-4000-8000-000000000002','Team B'),
('aa190000-0000-4000-8000-000000000003','Team C');
INSERT INTO auth.users(id,email) VALUES
('bb190000-0000-4000-8000-000000000001','owner-a@ci.example'),
('bb190000-0000-4000-8000-000000000002','owner-b@ci.example'),
('bb190000-0000-4000-8000-000000000003','owner-c@ci.example'),
('bb190000-0000-4000-8000-000000000004','worker-b@ci.example'),
('bb190000-0000-4000-8000-000000000011','w-bb190000-0000-4000-8000-000000000011@workspace.eg.local'),
('bb190000-0000-4000-8000-000000000012','w-bb190000-0000-4000-8000-000000000012@workspace.eg.local'),
('bb190000-0000-4000-8000-000000000013','w-bb190000-0000-4000-8000-000000000013@workspace.eg.local');
INSERT INTO public.profiles(id,organization_id,name,role,access_template,account_status) VALUES
('bb190000-0000-4000-8000-000000000001','aa190000-0000-4000-8000-000000000001','Owner A','boss','owner','active'),
('bb190000-0000-4000-8000-000000000002','aa190000-0000-4000-8000-000000000002','Owner B','boss','owner','active'),
('bb190000-0000-4000-8000-000000000003','aa190000-0000-4000-8000-000000000003','Owner C','boss','owner','active'),
('bb190000-0000-4000-8000-000000000004','aa190000-0000-4000-8000-000000000002','Worker B','employee','member','active');
-- Owner B creates invitation; owner C creates a third-team invitation.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bb190000-0000-4000-8000-000000000002',true);
SELECT set_config('ci.invite_b',public.workspace_create_invite('member')->>'code',true);
SELECT set_config('request.jwt.claim.sub','bb190000-0000-4000-8000-000000000003',true);
SELECT set_config('ci.invite_c',public.workspace_create_invite('admin')->>'code',true);
SELECT set_config('request.jwt.claim.sub','bb190000-0000-4000-8000-000000000004',true);
DO $$ BEGIN
 BEGIN PERFORM public.workspace_create_invite('admin'); RAISE EXCEPTION 'worker can invite'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF has_function_privilege('authenticated','public.workspace_provision_actor(uuid,uuid,text,uuid,text)','EXECUTE')
  OR has_function_privilege('authenticated','public.workspace_prepare_actor(uuid,uuid,text)','EXECUTE')
  OR has_function_privilege('authenticated','public.workspace_switch_target(uuid,uuid)','EXECUTE')
  OR has_function_privilege('anon','public.workspace_create_invite(text)','EXECUTE')
  OR has_table_privilege('authenticated','workspace_private.account_actors','SELECT') THEN RAISE EXCEPTION 'authority exposed'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT public.workspace_prepare_actor('bb190000-0000-4000-8000-000000000001',current_setting('ci.invite_b')::uuid,NULL);
SELECT public.workspace_provision_actor('bb190000-0000-4000-8000-000000000001','bb190000-0000-4000-8000-000000000011','w-bb190000-0000-4000-8000-000000000011@workspace.eg.local',current_setting('ci.invite_b')::uuid,NULL);
DO $$ BEGIN
 IF public.workspace_switch_target('bb190000-0000-4000-8000-000000000001','aa190000-0000-4000-8000-000000000002')->>'actor_id' IS DISTINCT FROM 'bb190000-0000-4000-8000-000000000011' THEN RAISE EXCEPTION 'B target incorrect'; END IF;
 IF public.workspace_switch_target('bb190000-0000-4000-8000-000000000011','aa190000-0000-4000-8000-000000000001')->>'actor_id' IS DISTINCT FROM 'bb190000-0000-4000-8000-000000000001' THEN RAISE EXCEPTION 'A target incorrect'; END IF;
 BEGIN PERFORM public.workspace_switch_target('bb190000-0000-4000-8000-000000000001','aa190000-0000-4000-8000-000000000003'); RAISE EXCEPTION 'unrelated C resolved'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.workspace_provision_actor('bb190000-0000-4000-8000-000000000001','bb190000-0000-4000-8000-000000000012','w-bb190000-0000-4000-8000-000000000012@workspace.eg.local',current_setting('ci.invite_c')::uuid,NULL); RAISE EXCEPTION 'third team accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN PERFORM public.workspace_provision_actor('bb190000-0000-4000-8000-000000000001','bb190000-0000-4000-8000-000000000012','w-bb190000-0000-4000-8000-000000000012@workspace.eg.local',NULL,'Second owned team'); RAISE EXCEPTION 'second owned team accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN PERFORM public.workspace_provision_actor('bb190000-0000-4000-8000-000000000003','bb190000-0000-4000-8000-000000000012','w-bb190000-0000-4000-8000-000000000012@workspace.eg.local',current_setting('ci.invite_b')::uuid,NULL); RAISE EXCEPTION 'consumed invite reused'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('ci.owned_org',public.workspace_provision_actor('bb190000-0000-4000-8000-000000000004','bb190000-0000-4000-8000-000000000013','w-bb190000-0000-4000-8000-000000000013@workspace.eg.local',NULL,'Worker owned team')->>'organization_id',true);
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.organization_memberships WHERE user_id='bb190000-0000-4000-8000-000000000001')<>2
 OR EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id='bb190000-0000-4000-8000-000000000011') THEN RAISE EXCEPTION 'canonical membership capacity incorrect'; END IF;
 BEGIN UPDATE auth.users SET encrypted_password='forbidden' WHERE id='bb190000-0000-4000-8000-000000000011'; RAISE EXCEPTION 'internal password changed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN DELETE FROM auth.users WHERE id='bb190000-0000-4000-8000-000000000001'; RAISE EXCEPTION 'root auth deleted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
('site-photos','aa190000-0000-4000-8000-000000000001/bb190000-0000-4000-8000-000000000001/a.jpg','{"size":100}'),
('site-photos','aa190000-0000-4000-8000-000000000002/bb190000-0000-4000-8000-000000000011/b.jpg','{"size":200}'),
('personal-workspace-covers','bb190000-0000-4000-8000-000000000001/cover.jpg','{"size":50}');
SET LOCAL ROLE authenticated;
-- Each immutable actor may clock in without mutating the other team's shift.
SELECT set_config('request.jwt.claim.sub','bb190000-0000-4000-8000-000000000001',true);
SELECT set_config('ci.shift_a',(public.clock_in_with_address_atomic(25.03,121.51,'CI A','CI address A')).id::text,true);
SELECT set_config('request.jwt.claim.sub','bb190000-0000-4000-8000-000000000013',true);
DO $$ BEGIN
 IF NOT public.current_user_is_boss_like() OR public.workspace_platform_operator() THEN RAISE EXCEPTION 'team owner gained platform privileges'; END IF;
 BEGIN INSERT INTO public.nlp_rules(organization_id,rule_key,kind,intent_id,payload,created_by,updated_by)
 VALUES(public.current_user_org_id(),'ci.forbidden','synonym','expense.advance','{"term":"先墊"}',auth.uid(),auth.uid());
 RAISE EXCEPTION 'new team can create private rules'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','bb190000-0000-4000-8000-000000000011',true);
SELECT set_config('ci.shift_b',(public.clock_in_with_address_atomic(25.04,121.52,'CI B','CI address B')).id::text,true);
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM public.attendance WHERE id=current_setting('ci.shift_a')::uuid)
 OR NOT EXISTS(SELECT 1 FROM public.attendance WHERE id=current_setting('ci.shift_b')::uuid AND user_id=auth.uid() AND organization_id=public.current_user_org_id()) THEN RAISE EXCEPTION 'cross-team attendance isolation failed'; END IF;
 IF public.current_user_org_id() IS DISTINCT FROM 'aa190000-0000-4000-8000-000000000002'::uuid
 OR public.current_user_is_boss_like()
 OR public.workspace_account_id() IS DISTINCT FROM 'bb190000-0000-4000-8000-000000000001'::uuid THEN RAISE EXCEPTION 'wrong team or privilege carried over'; END IF;
 IF EXISTS(SELECT 1 FROM public.organizations WHERE id='aa190000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'A visible in B'; END IF;
 IF public.current_team_storage_usage()->>'used_bytes' IS DISTINCT FROM '200' THEN RAISE EXCEPTION 'B usage leaked A'; END IF;
 IF jsonb_array_length(public.list_my_workspaces())<>2 OR (SELECT count(*) FROM storage.objects WHERE bucket_id='personal-workspace-covers')<>1 THEN RAISE EXCEPTION 'canonical account or cover inaccessible'; END IF;
 BEGIN INSERT INTO storage.objects(bucket_id,name) VALUES('personal-workspace-covers','bb190000-0000-4000-8000-000000000011/cover.jpg'); RAISE EXCEPTION 'duplicate actor cover'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','bb190000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 IF public.current_user_org_id() IS DISTINCT FROM 'aa190000-0000-4000-8000-000000000001'::uuid OR NOT public.current_user_is_boss_like()
 OR public.current_team_storage_usage()->>'used_bytes' IS DISTINCT FROM '100' THEN RAISE EXCEPTION 'original actor changed'; END IF;
 IF EXISTS(SELECT 1 FROM public.organizations WHERE id='aa190000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'B visible in A'; END IF;
 IF EXISTS(SELECT 1 FROM public.attendance WHERE id=current_setting('ci.shift_b')::uuid) OR NOT EXISTS(SELECT 1 FROM public.attendance WHERE id=current_setting('ci.shift_a')::uuid AND status='clocked_in') THEN RAISE EXCEPTION 'A shift changed by B'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','bb190000-0000-4000-8000-000000000002',true);
DO $$ BEGIN
 BEGIN PERFORM public.admin_purge_member_profile('bb190000-0000-4000-8000-000000000011','Owner A'); RAISE EXCEPTION 'linked profile purged'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE public.profiles SET account_status='disabled' WHERE id IN ('bb190000-0000-4000-8000-000000000011','bb190000-0000-4000-8000-000000000004');
SET LOCAL ROLE service_role;
DO $$ BEGIN
 BEGIN PERFORM public.workspace_switch_target('bb190000-0000-4000-8000-000000000001','aa190000-0000-4000-8000-000000000002'); RAISE EXCEPTION 'disabled team accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF public.workspace_switch_target('bb190000-0000-4000-8000-000000000004',NULL)->>'organization_id' IS DISTINCT FROM current_setting('ci.owned_org') THEN RAISE EXCEPTION 'disabled original team blocks own team login'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
