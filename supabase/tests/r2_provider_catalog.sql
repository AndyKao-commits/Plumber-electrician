-- Disposable PG17 CI only. All objects are synthetic catalog fixtures.
BEGIN;
INSERT INTO public.organizations(id,name) VALUES
 ('a2230000-0000-4000-8000-000000000001','CI catalog A'),('a2230000-0000-4000-8000-000000000002','CI catalog B');
INSERT INTO public.profiles(id,organization_id,name,role,access_template) VALUES
 ('b2230000-0000-4000-8000-000000000001','a2230000-0000-4000-8000-000000000001','CI owner','boss','owner'),
 ('b2230000-0000-4000-8000-000000000002','a2230000-0000-4000-8000-000000000001','CI member','employee','member'),
 ('b2230000-0000-4000-8000-000000000003','a2230000-0000-4000-8000-000000000002','CI other owner','boss','owner');
INSERT INTO public.sites(id,organization_id,name) VALUES
 ('c2230000-0000-4000-8000-000000000001','a2230000-0000-4000-8000-000000000001','CI restricted'),
 ('c2230000-0000-4000-8000-000000000002','a2230000-0000-4000-8000-000000000001','CI assigned');
INSERT INTO public.site_members(organization_id,site_id,user_id) VALUES
 ('a2230000-0000-4000-8000-000000000001','c2230000-0000-4000-8000-000000000002','b2230000-0000-4000-8000-000000000002');
INSERT INTO r2_private.media_objects(id,organization_id,actor_id,site_id,purpose,object_key,content_type,byte_size,sha256,state) VALUES
 ('d2230000-0000-4000-8000-000000000001','a2230000-0000-4000-8000-000000000001','b2230000-0000-4000-8000-000000000001','c2230000-0000-4000-8000-000000000001','site_photo','a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/r2/d2230000-0000-4000-8000-000000000001','image/png',200,repeat('a',64),'stored'),
 ('d2230000-0000-4000-8000-000000000002','a2230000-0000-4000-8000-000000000001','b2230000-0000-4000-8000-000000000001','c2230000-0000-4000-8000-000000000001','site_photo','a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/r2/d2230000-0000-4000-8000-000000000002','image/png',300,repeat('b',64),'writing'),
 ('d2230000-0000-4000-8000-000000000003','a2230000-0000-4000-8000-000000000001','b2230000-0000-4000-8000-000000000001',NULL,'receipt','a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/r2/d2230000-0000-4000-8000-000000000003','image/png',400,repeat('c',64),'stored');

DO $$ DECLARE k text; BEGIN
 IF has_schema_privilege('authenticated','r2_private','USAGE') OR has_table_privilege('service_role','r2_private.site_media_catalog','SELECT')
 OR has_function_privilege('anon','public.r2_read_locator(text)','EXECUTE') THEN RAISE EXCEPTION 'R2 catalog access leak'; END IF;
 SELECT object_key INTO k FROM r2_private.media_objects WHERE state='writing';
 IF NOT EXISTS(SELECT 1 FROM r2_private.site_media_catalog WHERE name=k) OR r2_private.media_ready(k) THEN RAISE EXCEPTION 'uncertain object incorrectly classified'; END IF;
 BEGIN
   INSERT INTO public.photo_uploads(organization_id,uploaded_by,site_id,storage_path,source,status,content_type,byte_size)
   VALUES ('a2230000-0000-4000-8000-000000000001','b2230000-0000-4000-8000-000000000001','c2230000-0000-4000-8000-000000000001',k,'app','linked','image/png',300);
   RAISE EXCEPTION 'unverified R2 registration accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 SELECT object_key INTO k FROM r2_private.media_objects WHERE id='d2230000-0000-4000-8000-000000000001';
 BEGIN
   INSERT INTO public.photo_uploads(organization_id,uploaded_by,site_id,storage_path,source,status,content_type,byte_size)
   VALUES ('a2230000-0000-4000-8000-000000000001','b2230000-0000-4000-8000-000000000001','c2230000-0000-4000-8000-000000000001',k,'app','linked','image/png',201);
   RAISE EXCEPTION 'wrong R2 size accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
INSERT INTO public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status,content_type,byte_size)
 SELECT 'e2230000-0000-4000-8000-000000000001',organization_id,actor_id,site_id,object_key,'app','linked',content_type,byte_size FROM r2_private.media_objects WHERE id='d2230000-0000-4000-8000-000000000001';
INSERT INTO public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status,content_type,byte_size)
 SELECT 'e2230000-0000-4000-8000-000000000003',organization_id,actor_id,site_id,object_key,'app-receipt','pending',content_type,byte_size FROM r2_private.media_objects WHERE id='d2230000-0000-4000-8000-000000000003';
INSERT INTO public.expense_reports(id,organization_id,site_name,item,amount,status,reported_by,reported_by_name,receipt_photo_path)
 SELECT 'f2230000-0000-4000-8000-000000000003',organization_id,'CI misc','CI R2 expense',100,'pending_review',actor_id,'CI owner',object_key FROM r2_private.media_objects WHERE id='d2230000-0000-4000-8000-000000000003';

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000003',true);
DO $$ BEGIN
 IF public.r2_read_locator('a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/r2/d2230000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'foreign team read'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000002',true);
DO $$ BEGIN
 IF public.r2_read_locator('a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/r2/d2230000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'unassigned site read'; END IF;
 IF public.r2_read_locator('a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/r2/d2230000-0000-4000-8000-000000000003') IS NOT NULL THEN RAISE EXCEPTION 'foreign receipt read'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000001',true);
DO $$ DECLARE ids uuid[]:=ARRAY['e2230000-0000-4000-8000-000000000001'::uuid]; k text:='a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/r2/d2230000-0000-4000-8000-000000000001'; j jsonb; BEGIN
 IF public.r2_read_locator(k)->>'object_key' IS DISTINCT FROM k THEN RAISE EXCEPTION 'owner locator failed'; END IF;
 j:=public.get_site_purge_inventory('c2230000-0000-4000-8000-000000000001');
 IF j->'known_attachment_inventory'->>'catalog_present' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'R2 inventory not counted: %',j; END IF;
 j:=public.prepare_construction_photo_delete(ids);
 IF j->0->>'object_exists' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'R2 file missing in delete prep'; END IF;
 IF public.r2_read_locator(k) IS NOT NULL THEN RAISE EXCEPTION 'deleting R2 file still readable'; END IF;
 BEGIN PERFORM public.confirm_construction_photo_delete(ids); RAISE EXCEPTION 'R2 metadata deleted before object'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='R2 metadata deleted before object' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true);
UPDATE r2_private.media_objects SET state='delete_pending' WHERE id='d2230000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 BEGIN PERFORM public.confirm_construction_photo_delete(ARRAY['e2230000-0000-4000-8000-000000000001'::uuid]); RAISE EXCEPTION 'pending R2 delete confirmed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='pending R2 delete confirmed' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true);
-- Synthetic state change represents a separately verified R2 HEAD 404.
UPDATE r2_private.media_objects SET state='released' WHERE id='d2230000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 IF public.confirm_construction_photo_delete(ARRAY['e2230000-0000-4000-8000-000000000001'::uuid])<>1 THEN RAISE EXCEPTION 'R2 confirmed removal did not finish'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true);
-- A pending R2 deletion is not valid evidence for any new finance reference.
UPDATE r2_private.media_objects SET state='delete_pending' WHERE id='d2230000-0000-4000-8000-000000000003';
DO $$ BEGIN
 BEGIN
   INSERT INTO public.expense_reports(organization_id,item,amount,status,reported_by,reported_by_name,receipt_photo_path)
   SELECT organization_id,'CI wrong receipt',100,'pending_review',actor_id,'CI owner',object_key FROM r2_private.media_objects WHERE id='d2230000-0000-4000-8000-000000000003';
   RAISE EXCEPTION 'pending R2 finance evidence accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='pending R2 finance evidence accepted' THEN RAISE; END IF; END;
END $$;
UPDATE r2_private.media_objects SET state='stored' WHERE id='d2230000-0000-4000-8000-000000000003';
-- A verified copy is invisible until explicitly activated, then still counted
-- only once. Removing a synthetic source does not lose the logical reference.
INSERT INTO storage.objects(id,bucket_id,name,version,metadata,updated_at) VALUES
 ('d2230000-0000-4000-8000-000000000004','site-photos','a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/legacy.png','d2230000-0000-4000-8000-000000000005','{"size":100,"mimetype":"image/png"}','2026-12-20 00:00:00+00');
INSERT INTO public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status)
 VALUES ('e2230000-0000-4000-8000-000000000004','a2230000-0000-4000-8000-000000000001','b2230000-0000-4000-8000-000000000001','c2230000-0000-4000-8000-000000000001','a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/legacy.png','app','linked');
INSERT INTO r2_private.legacy_copies(source_id,source_version,source_name,source_updated_at,byte_size,content_type,sha256,object_key)
 SELECT id,version,name,updated_at,100,'image/png',repeat('d',64),split_part(name,'/',1)||'/'||split_part(name,'/',2)||'/legacy/'||id::text||'/'||repeat('d',64) FROM storage.objects WHERE id='d2230000-0000-4000-8000-000000000004';
DO $$ DECLARE a uuid:='a2230000-0000-4000-8000-000000000001'; i uuid:='d2230000-0000-4000-8000-000000000004'; j jsonb; BEGIN
 IF (SELECT catalog_record FROM r2_private.site_media_catalog WHERE id=i) IS DISTINCT FROM (SELECT to_jsonb(o) FROM storage.objects o WHERE id=i) THEN RAISE EXCEPTION 'legacy snapshot altered'; END IF;
 UPDATE r2_private.legacy_copies SET state='active' WHERE source_id=i;
 j:=r2_private.team_usage(a);
 IF j->>'used_bytes'<>'500' OR j->>'object_count'<>'2' THEN RAISE EXCEPTION 'active copy counted twice %',j; END IF;
 DELETE FROM storage.objects WHERE id=i;
 j:=r2_private.team_usage(a);
 IF j->>'used_bytes'<>'500' OR j->>'object_count'<>'2' OR NOT EXISTS(SELECT 1 FROM r2_private.site_media_catalog WHERE id=i AND provider='r2' AND ready) THEN RAISE EXCEPTION 'active alias lost %',j; END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 IF NOT coalesce(public.r2_read_locator('a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/legacy.png')->>'object_key' LIKE '%/legacy/%',false) THEN RAISE EXCEPTION 'migrated alias lookup failed'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
