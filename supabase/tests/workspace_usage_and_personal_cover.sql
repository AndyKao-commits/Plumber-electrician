-- Run only in the existing isolated CI database. Storage rows here are
-- synthetic fixture metadata, not real uploaded files. Never run in production.
BEGIN;
INSERT INTO public.organizations(id,name) VALUES
('9a190000-0000-4000-8000-000000000001','CI workspace A'),
('9a190000-0000-4000-8000-000000000002','CI workspace B'),
('9a190000-0000-4000-8000-000000000003','CI unrelated C');
INSERT INTO public.profiles(id,organization_id,name,role,access_template,account_status) VALUES
('9b190000-0000-4000-8000-000000000001','9a190000-0000-4000-8000-000000000001','CI owner A','boss','owner','active'),
('9b190000-0000-4000-8000-000000000002','9a190000-0000-4000-8000-000000000002','CI owner B','boss','owner','active'),
('9b190000-0000-4000-8000-000000000003','9a190000-0000-4000-8000-000000000001','CI disabled','employee','member','disabled'),
('9b190000-0000-4000-8000-000000000004','9a190000-0000-4000-8000-000000000001','CI member A','employee','member','active');
INSERT INTO public.organization_memberships(user_id,organization_id,relationship,role) VALUES
('9b190000-0000-4000-8000-000000000001','9a190000-0000-4000-8000-000000000002','member','member');
INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
('site-photos','9a190000-0000-4000-8000-000000000001/9b190000-0000-4000-8000-000000000001/ci-1.jpg','{"size":100}'),
('site-photos','9a190000-0000-4000-8000-000000000001/9b190000-0000-4000-8000-000000000004/ci-2.jpg','{"size":"200"}'),
('site-photos','9a190000-0000-4000-8000-000000000001/9b190000-0000-4000-8000-000000000001/ci-unknown.jpg','{}'),
('site-photos','9a190000-0000-4000-8000-000000000002/9b190000-0000-4000-8000-000000000002/ci-3.jpg','{"size":700}'),
('personal-workspace-covers','9b190000-0000-4000-8000-000000000002/cover.jpg','{"size":1000}');
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='personal-workspace-covers' AND NOT public AND file_size_limit=200000 AND allowed_mime_types=ARRAY['image/jpeg']) THEN RAISE EXCEPTION 'cover bucket must be private and capped'; END IF;
 IF has_function_privilege('anon','public.list_my_workspaces()','EXECUTE') OR has_function_privilege('anon','public.current_team_storage_usage()','EXECUTE') THEN RAISE EXCEPTION 'anon RPC grant'; END IF;
 IF has_schema_privilege('authenticated','private','USAGE') THEN RAISE EXCEPTION 'existing private schema exposed'; END IF;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','9b190000-0000-4000-8000-000000000001',true);
DO $$ DECLARE r jsonb; m jsonb; BEGIN
 r:=public.current_team_storage_usage();
 IF r->>'organization_id'<>'9a190000-0000-4000-8000-000000000001' OR r->>'used_bytes'<>'300'
 OR (r->>'object_count')::int<>3 OR (r->>'unknown_size_count')::int<>1 OR r->>'quota_bytes'<>'2000000000' THEN RAISE EXCEPTION 'incorrect A usage %',r; END IF;
 m:=public.list_my_workspaces();
 IF jsonb_array_length(m)<>2 OR NOT m @> '[{"organization_id":"9a190000-0000-4000-8000-000000000002","role":"member","organizations":{"name":"CI workspace B"}}]'::jsonb THEN RAISE EXCEPTION 'missing joined-team name %',m; END IF;
 IF m @> '[{"organization_id":"9a190000-0000-4000-8000-000000000003"}]'::jsonb THEN RAISE EXCEPTION 'unrelated team leaked'; END IF;
 IF public.current_user_org_id()<>'9a190000-0000-4000-8000-000000000001' OR EXISTS (SELECT 1 FROM public.organizations WHERE id='9a190000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'membership visibility granted active business access'; END IF;
 IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='personal-workspace-covers') THEN RAISE EXCEPTION 'another account cover leaked'; END IF;
 INSERT INTO storage.objects(bucket_id,name,metadata) VALUES ('personal-workspace-covers','9b190000-0000-4000-8000-000000000001/cover.jpg','{"size":40}');
 UPDATE storage.objects SET metadata='{"size":50}' WHERE bucket_id='personal-workspace-covers' AND name='9b190000-0000-4000-8000-000000000001/cover.jpg';
 IF NOT FOUND THEN RAISE EXCEPTION 'own cover update denied'; END IF;
 BEGIN
  INSERT INTO storage.objects(bucket_id,name) VALUES ('personal-workspace-covers','9b190000-0000-4000-8000-000000000001/second.jpg');
  RAISE EXCEPTION 'second cover path allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  INSERT INTO storage.objects(bucket_id,name) VALUES ('personal-workspace-covers','9b190000-0000-4000-8000-000000000004/cover.jpg');
  RAISE EXCEPTION 'other account cover insert allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE storage.objects SET metadata='{"size":0}' WHERE bucket_id='personal-workspace-covers' AND name='9b190000-0000-4000-8000-000000000002/cover.jpg';
 IF FOUND THEN RAISE EXCEPTION 'other account cover modified'; END IF;
 DELETE FROM storage.objects WHERE bucket_id='personal-workspace-covers' AND name='9b190000-0000-4000-8000-000000000002/cover.jpg';
 IF FOUND THEN RAISE EXCEPTION 'other account cover deleted'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','9b190000-0000-4000-8000-000000000004',true);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='personal-workspace-covers') THEN RAISE EXCEPTION 'same-team personal cover leaked'; END IF;
 IF public.current_team_storage_usage()->>'used_bytes'<>'300' THEN RAISE EXCEPTION 'staff aggregate incorrect'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','9b190000-0000-4000-8000-000000000002',true);
DO $$ BEGIN
 IF public.current_team_storage_usage()->>'used_bytes'<>'700' THEN RAISE EXCEPTION 'B aggregate includes A'; END IF;
 IF jsonb_array_length(public.list_my_workspaces())<>1 THEN RAISE EXCEPTION 'foreign memberships leaked'; END IF;
 IF (SELECT count(*) FROM storage.objects WHERE bucket_id='personal-workspace-covers')<>1 THEN RAISE EXCEPTION 'B cover isolation failed'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','9b190000-0000-4000-8000-000000000003',true);
DO $$ BEGIN
 BEGIN PERFORM public.current_team_storage_usage(); RAISE EXCEPTION 'disabled user got usage'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.list_my_workspaces(); RAISE EXCEPTION 'disabled user got membership names'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO storage.objects(bucket_id,name) VALUES ('personal-workspace-covers','9b190000-0000-4000-8000-000000000003/cover.jpg'); RAISE EXCEPTION 'disabled user uploaded cover'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','9b190000-0000-4000-8000-000000000001',true);
DELETE FROM storage.objects WHERE bucket_id='personal-workspace-covers' AND name='9b190000-0000-4000-8000-000000000001/cover.jpg';
DO $$ BEGIN IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='personal-workspace-covers') THEN RAISE EXCEPTION 'own cover reset failed'; END IF; END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ BEGIN
 BEGIN PERFORM public.current_team_storage_usage(); RAISE EXCEPTION 'anonymous usage'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.list_my_workspaces(); RAISE EXCEPTION 'anonymous membership'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='personal-workspace-covers') THEN RAISE EXCEPTION 'anonymous cover read'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
