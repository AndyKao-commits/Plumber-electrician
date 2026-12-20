-- Synthetic objects in disposable PG17 CI only.
BEGIN;
INSERT INTO public.organizations(id,name) VALUES('a2240000-0000-4000-8000-000000000001','CI cutover A'),('a2240000-0000-4000-8000-000000000002','CI cutover B');
INSERT INTO public.profiles(id,organization_id,name,role,access_template) VALUES
('b2240000-0000-4000-8000-000000000001','a2240000-0000-4000-8000-000000000001','CI owner','boss','owner'),
('b2240000-0000-4000-8000-000000000002','a2240000-0000-4000-8000-000000000002','CI outsider','boss','owner');
INSERT INTO public.sites(id,organization_id,name) VALUES('c2240000-0000-4000-8000-000000000001','a2240000-0000-4000-8000-000000000001','CI site');
INSERT INTO storage.objects(id,bucket_id,name,version,metadata,updated_at) VALUES
('d2240000-0000-4000-8000-000000000001','site-photos','a2240000-0000-4000-8000-000000000001/b2240000-0000-4000-8000-000000000001/old.png','d2240000-0000-4000-8000-000000000002','{"size":100,"mimetype":"image/png"}','2026-12-20 00:00:00+00');
INSERT INTO public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status)
VALUES('e2240000-0000-4000-8000-000000000001','a2240000-0000-4000-8000-000000000001','b2240000-0000-4000-8000-000000000001','c2240000-0000-4000-8000-000000000001','a2240000-0000-4000-8000-000000000001/b2240000-0000-4000-8000-000000000001/old.png','app','linked');
INSERT INTO r2_private.legacy_copies(source_id,source_version,source_name,source_updated_at,byte_size,content_type,sha256,object_key)
 SELECT id,version,name,updated_at,100,'image/png',repeat('a',64),split_part(name,'/',1)||'/'||split_part(name,'/',2)||'/legacy/'||id::text||'/'||repeat('a',64) FROM storage.objects WHERE id='d2240000-0000-4000-8000-000000000001';
DO $$ BEGIN
 IF has_function_privilege('authenticated','public.r2_cutover_inventory()','EXECUTE') OR has_function_privilege('authenticated','public.r2_confirm_alias_deleted(uuid,uuid,text,text,text)','EXECUTE') OR has_function_privilege('service_role','r2_private.advance_cutover(text)','EXECUTE') THEN RAISE EXCEPTION 'cutover operation leaked'; END IF;
 IF r2_private.advance_cutover('frozen')<>'frozen' THEN RAISE EXCEPTION 'freeze failed'; END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2240000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 IF public.r2_media_mode()<>'frozen' THEN RAISE EXCEPTION 'mode not visible'; END IF;
 BEGIN
 INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('site-photos','a2240000-0000-4000-8000-000000000001/b2240000-0000-4000-8000-000000000001/new.png','{"size":100}');
 RAISE EXCEPTION 'legacy write allowed while frozen';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF public.r2_cutover_inventory()->>'mode'<>'frozen' OR jsonb_array_length(public.r2_cutover_inventory()->'sources')<>1 THEN RAISE EXCEPTION 'service inventory failed'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true);
DO $$ BEGIN
 IF r2_private.advance_cutover('migrating')<>'migrating' THEN RAISE EXCEPTION 'activation failed'; END IF;
 BEGIN PERFORM r2_private.advance_cutover('r2'); RAISE EXCEPTION 'early final switch'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='early final switch' THEN RAISE; END IF; END;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2240000-0000-4000-8000-000000000001',true);
DO $$ DECLARE k text:='a2240000-0000-4000-8000-000000000001/b2240000-0000-4000-8000-000000000001/old.png'; BEGIN
 IF public.r2_read_locator(k)->>'object_key' IS DISTINCT FROM split_part(k,'/',1)||'/'||split_part(k,'/',2)||'/legacy/d2240000-0000-4000-8000-000000000001/'||repeat('a',64) THEN RAISE EXCEPTION 'alias did not read while original retained'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true);
-- Synthetic storage catalog removal represents successful Storage API delete.
DELETE FROM storage.objects WHERE id='d2240000-0000-4000-8000-000000000001';
DO $$ BEGIN
 IF r2_private.advance_cutover('r2')<>'r2' THEN RAISE EXCEPTION 'final switch failed'; END IF;
 IF r2_private.team_usage('a2240000-0000-4000-8000-000000000001')->>'used_bytes'<>'100' THEN RAISE EXCEPTION 'alias quota incorrect'; END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2240000-0000-4000-8000-000000000002',true);
DO $$ DECLARE k text:='a2240000-0000-4000-8000-000000000001/b2240000-0000-4000-8000-000000000001/old.png';BEGIN
 IF public.r2_read_locator(k) IS NOT NULL THEN RAISE EXCEPTION 'cross-team alias read'; END IF;
 BEGIN PERFORM public.r2_prepare_web_delete(k); RAISE EXCEPTION 'cross-team alias deletion'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','b2240000-0000-4000-8000-000000000001',true);
DO $$ DECLARE k text:='a2240000-0000-4000-8000-000000000001/b2240000-0000-4000-8000-000000000001/old.png';BEGIN
 IF public.r2_read_locator(k) IS NULL THEN RAISE EXCEPTION 'alias read failed'; END IF;
 PERFORM public.prepare_construction_photo_delete(ARRAY['e2240000-0000-4000-8000-000000000001'::uuid]);
 IF public.r2_prepare_web_delete(k)->>'state'<>'delete_pending' THEN RAISE EXCEPTION 'alias prepare failed'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true);
DO $$ BEGIN IF r2_private.team_usage('a2240000-0000-4000-8000-000000000001')->>'used_bytes'<>'100' THEN RAISE EXCEPTION 'early alias release'; END IF; END $$;
SET LOCAL ROLE service_role;
SELECT public.r2_confirm_alias_deleted('d2240000-0000-4000-8000-000000000001','a2240000-0000-4000-8000-000000000001','a2240000-0000-4000-8000-000000000001/b2240000-0000-4000-8000-000000000001/old.png','d2240000-0000-4000-8000-000000000002','a2240000-0000-4000-8000-000000000001/b2240000-0000-4000-8000-000000000001/legacy/d2240000-0000-4000-8000-000000000001/'||repeat('a',64));
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2240000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 IF public.confirm_construction_photo_delete(ARRAY['e2240000-0000-4000-8000-000000000001'::uuid])<>1 THEN RAISE EXCEPTION 'alias confirmation failed'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN IF r2_private.team_usage('a2240000-0000-4000-8000-000000000001')->>'used_bytes'<>'0' THEN RAISE EXCEPTION 'alias quota not released'; END IF; END $$;
ROLLBACK;
