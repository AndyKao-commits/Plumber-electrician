-- Included after the populated lifecycle fixture. No data persists.
DO $$ BEGIN
 IF has_function_privilege('anon','public.candidate_export_team_records(uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.candidate_export_team_records(uuid)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.candidate_export_team_records(uuid)','EXECUTE')
 OR has_function_privilege('authenticated','workspace_private.candidate_team_export_snapshot(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'export ACL incorrect'; END IF;
END $$;
INSERT INTO public.audit_logs(organization_id,actor_id,actor_name,action,target_type,target_id,before_json,result)
VALUES('ac720000-0000-4000-8000-000000000002','bc720000-0000-4000-8000-000000000002','CI B','test.export','profile','CI','CI-DO-NOT-EXPORT','ok');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000003"}',true);
DO $$
DECLARE v_org uuid:='ac720000-0000-4000-8000-000000000002'; v_payload text; v_data jsonb; v record;
BEGIN
 v_payload:=public.candidate_export_team_records(v_org); v_data:=v_payload::jsonb;
 IF v_data->>'format'<>'eg-team-records-v1' OR v_data->>'organization_id'<>v_org::text
 OR v_data->>'attachments_included'<>'false' OR v_payload LIKE '%CI-DO-NOT-EXPORT%'
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(v_data->'records'->'profiles') x WHERE x ?| ARRAY['login_id','line_user_id','email','must_change_password'])
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_data->'records'->'sites') x WHERE x->>'name'='CI B site')
 THEN RAISE EXCEPTION 'B export shape or sanitization wrong'; END IF;
 FOR v IN SELECT * FROM jsonb_each(v_data->'records') LOOP
  IF jsonb_array_length(v.value)<>(v_data->'counts'->>v.key)::int
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(v.value) x WHERE
   (CASE WHEN v.key='organizations' THEN x->>'id' ELSE x->>'organization_id' END) IS DISTINCT FROM v_org::text)
  THEN RAISE EXCEPTION 'wrong export scope/count for %',v.key; END IF;
 END LOOP;
 BEGIN PERFORM public.candidate_export_team_records('ac720000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'foreign export accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.candidate_export_team_records(current_setting('ci.canonical_d_org')::uuid); RAISE EXCEPTION 'joined export accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000008"}',true);
DO $$ BEGIN
 BEGIN PERFORM public.candidate_export_team_records('ac720000-0000-4000-8000-000000000002'); RAISE EXCEPTION 'revoked session exported'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000003","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000007"}',true);
DO $$
DECLARE v_data jsonb; v_org uuid:=current_setting('ci.canonical_d_org')::uuid;
BEGIN
 v_data:=public.candidate_export_team_records(v_org)::jsonb;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_data->'records'->'attendance') x WHERE x->>'id'=current_setting('ci.departure_shift'))
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_data->'records'->'profiles') x WHERE x->>'id'=current_setting('ci.b_d_profile') AND x->>'account_status'='disabled')
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_data->'records'->'r2_media_objects') x WHERE x->>'id'='f6720000-0000-4000-8000-000000000001')
 THEN RAISE EXCEPTION 'D historical records missing'; END IF;
 BEGIN PERFORM public.candidate_export_team_records('ac720000-0000-4000-8000-000000000002'); RAISE EXCEPTION 'D foreign export accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- A newly joined member session cannot export even the team it is scoped to.
INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES
 ('dc720000-0000-4000-8000-000000000010','bc720000-0000-4000-8000-000000000002',now(),now());
SET LOCAL ROLE service_role;
SELECT public.candidate_bind_workspace_session('bc720000-0000-4000-8000-000000000002','dc720000-0000-4000-8000-000000000003','dc720000-0000-4000-8000-000000000010',current_setting('ci.canonical_d_org')::uuid);
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000010"}',true);
DO $$ BEGIN
 IF public.current_user_org_id() IS DISTINCT FROM current_setting('ci.canonical_d_org')::uuid THEN RAISE EXCEPTION 'member scope missing'; END IF;
 BEGIN PERFORM public.candidate_export_team_records(current_setting('ci.canonical_d_org')::uuid); RAISE EXCEPTION 'member export accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.candidate_export_team_records('ac720000-0000-4000-8000-000000000002'); RAISE EXCEPTION 'member scope exported owned team'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.audit_logs WHERE action='workspace.export' AND organization_id='ac720000-0000-4000-8000-000000000002' AND actor_id='bc720000-0000-4000-8000-000000000002')<>1
 OR (SELECT count(*) FROM public.audit_logs WHERE action='workspace.export' AND organization_id=current_setting('ci.canonical_d_org')::uuid AND actor_id=current_setting('ci.canonical_d_profile')::uuid)<>1
 THEN RAISE EXCEPTION 'export audit attribution wrong'; END IF;
END $$;

-- Owner attachment manifest: registered R2 originals only, aliases included
-- through the existing locator; inaccessible/unregistered rows are reported.
DO $$ BEGIN
 IF has_function_privilege('anon','public.candidate_export_attachment_manifest(uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.candidate_export_attachment_manifest(uuid)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.candidate_export_attachment_manifest(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'attachment export ACL invalid'; END IF;
END $$;
-- Synthetic already-migrated alias, with no physical or formal R2 access.
SELECT set_config('request.jwt.claim.sub','',true);
SELECT set_config('request.jwt.claims','{}',true);
INSERT INTO public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status)
VALUES('f7720000-0000-4000-8000-000000000001','ac720000-0000-4000-8000-000000000002',
 'bc720000-0000-4000-8000-000000000002','cc720000-0000-4000-8000-000000000002',
 'ac720000-0000-4000-8000-000000000002/bc720000-0000-4000-8000-000000000002/legacy-export.png','app','linked');
INSERT INTO r2_private.legacy_copies(source_id,source_version,source_name,source_updated_at,byte_size,content_type,sha256,object_key,state)
VALUES('f7720000-0000-4000-8000-000000000002','CI-legacy-version',
 'ac720000-0000-4000-8000-000000000002/bc720000-0000-4000-8000-000000000002/legacy-export.png',now(),42,'image/png',repeat('b',64),
 'ac720000-0000-4000-8000-000000000002/bc720000-0000-4000-8000-000000000002/legacy/f7720000-0000-4000-8000-000000000002/'||repeat('b',64),'active');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000003"}',true);
DO $$
DECLARE v_org uuid:='ac720000-0000-4000-8000-000000000002'; v_data jsonb;
BEGIN
 v_data:=public.candidate_export_attachment_manifest(v_org);
 IF v_data->>'organization_id' IS DISTINCT FROM v_org::text
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_data->'files') x WHERE x->>'path'=current_setting('ci.canonical_media_receipt') AND x->>'sha256'=repeat('a',64))
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_data->'files') x WHERE x->>'path'=current_setting('ci.canonical_media_restricted'))
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_data->'files') x WHERE x->>'path' LIKE '%/legacy-export.png' AND x->>'sha256'=repeat('b',64) AND x->>'byte_size'='42')
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(v_data->'files') x WHERE split_part(x->>'path','/',1)<>v_org::text OR x->>'path'=current_setting('ci.canonical_media_b') OR x ? 'object_key')
 THEN RAISE EXCEPTION 'attachment manifest scope/evidence invalid'; END IF;
 BEGIN PERFORM public.candidate_export_attachment_manifest(current_setting('ci.canonical_d_org')::uuid); RAISE EXCEPTION 'foreign attachment export accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000010"}',true);
DO $$ BEGIN
 BEGIN PERFORM public.candidate_export_attachment_manifest(current_setting('ci.canonical_d_org')::uuid); RAISE EXCEPTION 'member attachment export accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000003","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000007"}',true);
DO $$
DECLARE m jsonb;
BEGIN
 m:=public.candidate_export_attachment_manifest(current_setting('ci.canonical_d_org')::uuid);
 IF (m->>'unregistered_count')::int<1 OR EXISTS(SELECT 1 FROM jsonb_array_elements(m->'files') x WHERE x->>'id'='f6720000-0000-4000-8000-000000000001')
 THEN RAISE EXCEPTION 'unregistered object exposed or silently omitted'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE action='workspace.attachment_export' AND actor_id=current_setting('ci.canonical_d_profile')::uuid AND organization_id=current_setting('ci.canonical_d_org')::uuid)
 THEN RAISE EXCEPTION 'attachment manifest audit scope invalid'; END IF;
END $$;
