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

INSERT INTO public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status,content_type,byte_size)
 SELECT 'e2230000-0000-4000-8000-000000000001',organization_id,actor_id,site_id,object_key,'app','linked',content_type,byte_size FROM r2_private.media_objects WHERE id='d2230000-0000-4000-8000-000000000001';
INSERT INTO public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status,content_type,byte_size)
 SELECT 'e2230000-0000-4000-8000-000000000003',organization_id,actor_id,site_id,object_key,'app-receipt','pending',content_type,byte_size FROM r2_private.media_objects WHERE id='d2230000-0000-4000-8000-000000000003';
INSERT INTO public.expense_reports(id,organization_id,site_name,item,amount,status,reported_by,reported_by_name,receipt_photo_path)
 SELECT 'f2230000-0000-4000-8000-000000000003',organization_id,'CI misc','CI R2 expense',100,'pending_review',actor_id,'CI owner',object_key FROM r2_private.media_objects WHERE id='d2230000-0000-4000-8000-000000000003';
DO $$ BEGIN
 IF has_function_privilege('anon','public.r2_prepare_web_delete(text)','EXECUTE') OR has_function_privilege('authenticated','public.r2_prepare_line_delete(uuid,uuid,uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'R2 delete RPC public leak'; END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000003',true);
DO $$ BEGIN
 BEGIN PERFORM public.r2_prepare_web_delete('a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/r2/d2230000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'foreign deletion accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000001',true);
DO $$ DECLARE k text:='a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/r2/d2230000-0000-4000-8000-000000000001'; ids uuid[]:=ARRAY['e2230000-0000-4000-8000-000000000001'::uuid]; BEGIN
 BEGIN PERFORM public.r2_prepare_web_delete(k); RAISE EXCEPTION 'unprepared deletion accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.r2_prepare_web_delete(replace(k,'000000000001/r2/d2230000-0000-4000-8000-000000000001','000000000001/r2/d2230000-0000-4000-8000-000000000003')); RAISE EXCEPTION 'protected receipt deletion accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.prepare_construction_photo_delete(ids);
 IF public.r2_prepare_web_delete(k)->>'state' IS DISTINCT FROM 'delete_pending' THEN RAISE EXCEPTION 'authorized delete failed'; END IF;
 IF public.r2_prepare_web_delete(k)->>'state' IS DISTINCT FROM 'delete_pending' THEN RAISE EXCEPTION 'manual replay failed'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true);
DO $$ BEGIN
 IF r2_private.team_usage('a2230000-0000-4000-8000-000000000001')->>'used_bytes'<>'600' THEN RAISE EXCEPTION 'pending deletion incorrectly released capacity'; END IF;
END $$;
SET LOCAL ROLE service_role;
SELECT public.r2_transition_media('d2230000-0000-4000-8000-000000000001','a2230000-0000-4000-8000-000000000001','confirm_deleted',NULL,NULL,true);
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000001',true);
DO $$ DECLARE i uuid:='f2230000-0000-4000-8000-000000000003'; j jsonb; k text:='a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/r2/d2230000-0000-4000-8000-000000000003'; BEGIN
 IF public.confirm_construction_photo_delete(ARRAY['e2230000-0000-4000-8000-000000000001'::uuid])<>1 THEN RAISE EXCEPTION 'photo confirm failed'; END IF;
 j:=public.get_field_finance_delete_preview('expense',i);
 IF j->>'attachmentCount'<>'1' THEN RAISE EXCEPTION 'R2 expense attachment missing: %',j; END IF;
 j:=public.delete_field_finance_confirmed('expense',i,j);
 IF j->>'storage_pending'<>'1' THEN RAISE EXCEPTION 'expense purge not prepared'; END IF;
 IF public.r2_prepare_web_delete(k)->>'state' IS DISTINCT FROM 'delete_pending' THEN RAISE EXCEPTION 'expense cleanup not authorized'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true);
DO $$ BEGIN
 IF r2_private.team_usage('a2230000-0000-4000-8000-000000000001')->>'used_bytes'<>'400' THEN RAISE EXCEPTION 'verified deletion did not release 200 bytes'; END IF;
END $$;
SET LOCAL ROLE service_role;
SELECT public.r2_transition_media('d2230000-0000-4000-8000-000000000003','a2230000-0000-4000-8000-000000000001','confirm_deleted',NULL,NULL,true);
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 IF public.confirm_site_purge_cleanup('f2230000-0000-4000-8000-000000000003')<>1 THEN RAISE EXCEPTION 'finance cleanup confirmation failed'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true);
-- LINE pending batch, including denial of mismatched batch identity.
INSERT INTO r2_private.media_objects(id,organization_id,actor_id,site_id,purpose,object_key,content_type,byte_size,sha256,state)
 VALUES('d2230000-0000-4000-8000-000000000005','a2230000-0000-4000-8000-000000000001','b2230000-0000-4000-8000-000000000001',NULL,'line_photo','a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/r2/d2230000-0000-4000-8000-000000000005','image/png',100,repeat('d',64),'stored');
INSERT INTO public.photo_uploads(id,organization_id,uploaded_by,storage_path,source,status,content_type,byte_size,batch_id)
 SELECT 'e2230000-0000-4000-8000-000000000005',organization_id,actor_id,object_key,'line','pending',content_type,byte_size,'f2230000-0000-4000-8000-000000000005' FROM r2_private.media_objects WHERE id='d2230000-0000-4000-8000-000000000005';
SET LOCAL ROLE service_role;
DO $$ DECLARE org uuid:='a2230000-0000-4000-8000-000000000001'; actor uuid:='b2230000-0000-4000-8000-000000000001'; batch uuid:='f2230000-0000-4000-8000-000000000005'; k text:=org::text||'/'||actor::text||'/r2/d2230000-0000-4000-8000-000000000005'; BEGIN
 BEGIN PERFORM public.r2_prepare_line_delete(org,actor,batch,k); RAISE EXCEPTION 'unprepared LINE delete'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.prepare_line_draft_media_delete(org,actor,batch);
 BEGIN PERFORM public.r2_prepare_line_delete(org,actor,'f2230000-0000-4000-8000-000000000006',k); RAISE EXCEPTION 'wrong LINE batch'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF public.r2_prepare_line_delete(org,actor,batch,k)->>'state'<>'delete_pending' THEN RAISE EXCEPTION 'LINE delete failed'; END IF;
 PERFORM public.r2_transition_media('d2230000-0000-4000-8000-000000000005',org,'confirm_deleted',NULL,NULL,true);
 IF public.confirm_line_draft_media_delete(org,actor,batch,ARRAY['e2230000-0000-4000-8000-000000000005'::uuid])<>1 THEN RAISE EXCEPTION 'LINE delete confirm failed'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF r2_private.team_usage('a2230000-0000-4000-8000-000000000001')->>'used_bytes'<>'0' OR r2_private.team_usage('a2230000-0000-4000-8000-000000000001')->>'reserved_bytes'<>'300' THEN RAISE EXCEPTION 'wrong final quota or uncertain upload freed'; END IF;
END $$;
-- Full site purge produces an exact provider cleanup record, then photo
-- registration must not be resurrected while the object is still present.
INSERT INTO public.sites(id,organization_id,name) VALUES('c2230000-0000-4000-8000-000000000004','a2230000-0000-4000-8000-000000000001','CI R2 purge');
INSERT INTO r2_private.media_objects(id,organization_id,actor_id,site_id,purpose,object_key,content_type,byte_size,sha256,state)
 VALUES('d2230000-0000-4000-8000-000000000006','a2230000-0000-4000-8000-000000000001','b2230000-0000-4000-8000-000000000001','c2230000-0000-4000-8000-000000000004','site_photo','a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/r2/d2230000-0000-4000-8000-000000000006','image/png',100,repeat('e',64),'stored');
INSERT INTO public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status,content_type,byte_size)
 SELECT 'e2230000-0000-4000-8000-000000000006',organization_id,actor_id,site_id,object_key,'app','linked',content_type,byte_size FROM r2_private.media_objects WHERE id='d2230000-0000-4000-8000-000000000006';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000001',true);
DO $$ DECLARE sid uuid:='c2230000-0000-4000-8000-000000000004'; BEGIN
 IF public.delete_site_permanently(sid,'CI R2 purge',public.get_site_purge_inventory(sid))->>'site_id' IS DISTINCT FROM sid::text THEN RAISE EXCEPTION 'R2 site purge failed'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true);
DO $$ BEGIN
 BEGIN
  INSERT INTO public.photo_uploads(organization_id,uploaded_by,site_id,storage_path,source,status,content_type,byte_size)
   SELECT organization_id,actor_id,site_id,object_key,'app','linked',content_type,byte_size FROM r2_private.media_objects WHERE id='d2230000-0000-4000-8000-000000000006';
  RAISE EXCEPTION 'purged object registered again';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 IF public.r2_prepare_web_delete('a2230000-0000-4000-8000-000000000001/b2230000-0000-4000-8000-000000000001/r2/d2230000-0000-4000-8000-000000000006')->>'state'<>'delete_pending' THEN RAISE EXCEPTION 'site cleanup not authorized'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT public.r2_transition_media('d2230000-0000-4000-8000-000000000006','a2230000-0000-4000-8000-000000000001','confirm_deleted',NULL,NULL,true);
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2230000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 IF public.confirm_site_purge_cleanup('c2230000-0000-4000-8000-000000000004')<>1 THEN RAISE EXCEPTION 'site cleanup confirm failed'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
