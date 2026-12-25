-- CI-only synthetic R2 catalog. No provider requests or production objects.
-- Caller is A owner; seed exact catalog reservations as the trusted server.
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true);
SELECT set_config('request.jwt.claims','{}',true);
INSERT INTO public.sites(id,organization_id,name) VALUES
 ('cc720000-0000-4000-8000-000000000004','ac720000-0000-4000-8000-000000000002','CI B restricted site');
INSERT INTO public.site_members(organization_id,site_id,user_id) VALUES
 ('ac720000-0000-4000-8000-000000000002','cc720000-0000-4000-8000-000000000002',current_setting('ci.canonical_b_profile')::uuid);
INSERT INTO r2_private.media_objects(id,organization_id,actor_id,site_id,purpose,object_key,content_type,byte_size,sha256,state)
 SELECT i,org,actor,site,purpose,org::text||'/'||actor::text||'/r2/'||i::text,'image/png',bytes,repeat('a',64),'stored'
 FROM (VALUES
 ('f2720000-0000-4000-8000-000000000001'::uuid,'ac720000-0000-4000-8000-000000000001'::uuid,'bc720000-0000-4000-8000-000000000001'::uuid,'cc720000-0000-4000-8000-000000000001'::uuid,'site_photo',50),
 ('f2720000-0000-4000-8000-000000000002','ac720000-0000-4000-8000-000000000002',current_setting('ci.canonical_b_profile')::uuid,'cc720000-0000-4000-8000-000000000002','site_photo',100),
 ('f2720000-0000-4000-8000-000000000003','ac720000-0000-4000-8000-000000000002','bc720000-0000-4000-8000-000000000002','cc720000-0000-4000-8000-000000000004','site_photo',200),
 ('f2720000-0000-4000-8000-000000000004','ac720000-0000-4000-8000-000000000002','bc720000-0000-4000-8000-000000000002',NULL,'receipt',300)
 ) v(i,org,actor,site,purpose,bytes);
INSERT INTO public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status,content_type,byte_size)
 SELECT id,organization_id,actor_id,site_id,object_key,CASE WHEN purpose='receipt' THEN 'app-receipt' ELSE 'app' END,
 CASE WHEN purpose='receipt' THEN 'pending' ELSE 'linked' END,content_type,byte_size
 FROM r2_private.media_objects WHERE id IN ('f2720000-0000-4000-8000-000000000001','f2720000-0000-4000-8000-000000000003','f2720000-0000-4000-8000-000000000004');
SELECT set_config('ci.canonical_media_a',(SELECT object_key FROM r2_private.media_objects WHERE id='f2720000-0000-4000-8000-000000000001'),true);
SELECT set_config('ci.canonical_media_b',(SELECT object_key FROM r2_private.media_objects WHERE id='f2720000-0000-4000-8000-000000000002'),true);
SELECT set_config('ci.canonical_media_restricted',(SELECT object_key FROM r2_private.media_objects WHERE id='f2720000-0000-4000-8000-000000000003'),true);
SELECT set_config('ci.canonical_media_receipt',(SELECT object_key FROM r2_private.media_objects WHERE id='f2720000-0000-4000-8000-000000000004'),true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000002"}',true);
DO $worker$
DECLARE b uuid:='ac720000-0000-4000-8000-000000000002';
 worker uuid:=current_setting('ci.canonical_b_profile')::uuid;
 i uuid:='f2720000-0000-4000-8000-000000000002';
 k text:=current_setting('ci.canonical_media_b');
 j jsonb;
BEGIN
 BEGIN
  INSERT INTO public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status,content_type,byte_size)
  VALUES(i,b,auth.uid(),'cc720000-0000-4000-8000-000000000002',k,'app','linked','image/png',100);
  RAISE EXCEPTION 'B worker impersonated canonical root in media';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 INSERT INTO public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status,content_type,byte_size)
 VALUES(i,b,worker,'cc720000-0000-4000-8000-000000000002',k,'app','linked','image/png',100);
 IF public.r2_read_locator(k)->>'object_key' IS DISTINCT FROM k
 OR public.r2_read_locator(current_setting('ci.canonical_media_a')) IS NOT NULL
 OR public.r2_read_locator(current_setting('ci.canonical_media_restricted')) IS NOT NULL
 OR public.r2_read_locator(current_setting('ci.canonical_media_receipt')) IS NOT NULL
 OR (SELECT count(*) FROM public.photo_uploads)<>1 THEN RAISE EXCEPTION 'B worker media isolation failed'; END IF;
 j:=public.current_team_storage_usage();
 IF j->>'organization_id' IS DISTINCT FROM b::text OR j->>'used_bytes' IS DISTINCT FROM '600' OR j->>'quota_bytes' IS DISTINCT FROM '2000000000'
 THEN RAISE EXCEPTION 'B quota not scoped: %',j; END IF;
 BEGIN PERFORM public.prepare_construction_photo_delete(ARRAY['f2720000-0000-4000-8000-000000000003'::uuid]);
 RAISE EXCEPTION 'B worker deleted restricted photo'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.prepare_construction_photo_delete(ARRAY['f2720000-0000-4000-8000-000000000004'::uuid]);
 RAISE EXCEPTION 'B worker deleted financial evidence'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.r2_prepare_web_delete(k);
 RAISE EXCEPTION 'unconfirmed deletion accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 j:=public.prepare_construction_photo_delete(ARRAY[i]);
 IF j->0->>'object_exists' IS DISTINCT FROM 'true'
 OR NOT EXISTS(SELECT 1 FROM public.photo_uploads WHERE id=i AND deletion_requested_by=worker)
 OR public.r2_read_locator(k) IS NOT NULL THEN RAISE EXCEPTION 'B deletion intent incorrect'; END IF;
 j:=public.r2_prepare_web_delete(k);
 IF j->>'state' IS DISTINCT FROM 'delete_pending' OR j->>'object_key' IS DISTINCT FROM k THEN RAISE EXCEPTION 'B provider delete intent incorrect'; END IF;
 BEGIN PERFORM public.confirm_construction_photo_delete(ARRAY[i]);
 RAISE EXCEPTION 'unverified physical deletion accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='unverified physical deletion accepted' THEN RAISE; END IF; END;
END $worker$;
-- A owner cannot use the same canonical login to finalize B media deletion.
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000001"}',true);
DO $$ BEGIN
 IF public.r2_read_locator(current_setting('ci.canonical_media_a'))->>'object_key' IS DISTINCT FROM current_setting('ci.canonical_media_a')
 OR public.r2_read_locator(current_setting('ci.canonical_media_b')) IS NOT NULL
 OR public.current_team_storage_usage()->>'used_bytes' IS DISTINCT FROM '50' THEN RAISE EXCEPTION 'A media/quota leak'; END IF;
 BEGIN PERFORM public.r2_prepare_web_delete(current_setting('ci.canonical_media_b'));
 RAISE EXCEPTION 'A owner deleted B file'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true);
SELECT set_config('request.jwt.claims','{}',true);
-- Synthetic released state stands in for a verified provider HEAD 404;
-- the existing R2 transport tests independently exercise provider verification.
UPDATE r2_private.media_objects SET state='released' WHERE id='f2720000-0000-4000-8000-000000000002' AND state='delete_pending';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000002"}',true);
DO $$ BEGIN
 IF public.confirm_construction_photo_delete(ARRAY['f2720000-0000-4000-8000-000000000002'::uuid])<>1
 OR public.current_team_storage_usage()->>'used_bytes' IS DISTINCT FROM '500' THEN RAISE EXCEPTION 'B deletion/usage not finalized'; END IF;
END $$;
-- Independent B owner verifies audit identity and that other evidence survives.
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000002","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000003"}',true);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE organization_id='ac720000-0000-4000-8000-000000000002' AND action='photo.delete' AND actor_id=current_setting('ci.canonical_b_profile')::uuid AND target_id='f2720000-0000-4000-8000-000000000002')
 OR public.r2_read_locator(current_setting('ci.canonical_media_restricted')) IS NULL
 OR public.r2_read_locator(current_setting('ci.canonical_media_receipt')) IS NULL
 THEN RAISE EXCEPTION 'B deletion audit or evidence incorrect'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','bc720000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"bc720000-0000-4000-8000-000000000001","aal":"aal1","session_id":"dc720000-0000-4000-8000-000000000001"}',true);
