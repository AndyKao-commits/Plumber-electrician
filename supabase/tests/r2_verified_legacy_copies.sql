-- Synthetic CI metadata only. No source or destination bytes are changed.
BEGIN;
INSERT INTO public.organizations(id,name) VALUES ('a2220000-0000-4000-8000-000000000001','CI verified copy');
INSERT INTO public.profiles(id,organization_id,name,role,access_template) VALUES
('b2220000-0000-4000-8000-000000000001','a2220000-0000-4000-8000-000000000001','CI owner','boss','owner');
INSERT INTO storage.objects(id,bucket_id,name,version,metadata,updated_at) VALUES
('c2220000-0000-4000-8000-000000000001','site-photos','a2220000-0000-4000-8000-000000000001/b2220000-0000-4000-8000-000000000001/ci.png','d2220000-0000-4000-8000-000000000001','{"size":100,"mimetype":"image/png"}','2026-12-20 00:00:00+00');
DO $$
DECLARE i uuid:='c2220000-0000-4000-8000-000000000001'; v text:='d2220000-0000-4000-8000-000000000001'; ts timestamptz:='2026-12-20 00:00:00+00';
 n text:='a2220000-0000-4000-8000-000000000001/b2220000-0000-4000-8000-000000000001/ci.png'; h text:=repeat('a',64);
 k text:='a2220000-0000-4000-8000-000000000001/b2220000-0000-4000-8000-000000000001/legacy/'||i::text||'/'||h;
BEGIN
 IF has_table_privilege('authenticated','r2_private.legacy_copies','SELECT') OR has_table_privilege('service_role','r2_private.legacy_copies','INSERT')
 OR has_function_privilege('service_role','r2_private.record_legacy_copy(uuid,text,text,timestamptz,bigint,text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'copy evidence exposed'; END IF;
 BEGIN PERFORM r2_private.record_legacy_copy(i,v,n,ts,101,'image/png',h,k); RAISE EXCEPTION 'wrong size accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM r2_private.record_legacy_copy(i,'stale',n,ts,100,'image/png',h,k); RAISE EXCEPTION 'stale version accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM r2_private.record_legacy_copy(i,v,n,ts,100,'image/png',h,'foreign/'||k); RAISE EXCEPTION 'foreign path accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 IF NOT r2_private.record_legacy_copy(i,v,n,ts,100,'image/png',h,k) OR NOT r2_private.record_legacy_copy(i,v,n,ts,100,'image/png',h,k) THEN RAISE EXCEPTION 'copy record failed'; END IF;
 IF (SELECT count(*) FROM r2_private.legacy_copies WHERE source_id=i)<>1 THEN RAISE EXCEPTION 'copy duplication'; END IF;
 BEGIN PERFORM r2_private.record_legacy_copy(i,v,n,ts,100,'image/png',repeat('b',64),replace(k,h,repeat('b',64))); RAISE EXCEPTION 'copy evidence overwritten'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2220000-0000-4000-8000-000000000001',true);
DO $$ DECLARE j jsonb:=public.current_team_storage_usage(); BEGIN
 IF j->>'used_bytes'<>'100' OR j->>'object_count'<>'1' THEN RAISE EXCEPTION 'copy double-counted logical storage'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
