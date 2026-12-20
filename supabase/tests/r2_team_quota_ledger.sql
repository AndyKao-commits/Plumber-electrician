-- Synthetic rows only in the existing isolated database CI. No real R2 writes.
BEGIN;
INSERT INTO public.organizations(id,name) VALUES
('a2200000-0000-4000-8000-000000000001','CI R2 A'),
('a2200000-0000-4000-8000-000000000002','CI R2 B');
INSERT INTO public.profiles(id,organization_id,name,role,access_template,account_status,permission_overrides) VALUES
('b2200000-0000-4000-8000-000000000001','a2200000-0000-4000-8000-000000000001','CI R2 A','boss','owner','active',NULL),
('b2200000-0000-4000-8000-000000000002','a2200000-0000-4000-8000-000000000002','CI R2 B','boss','owner','active',NULL),
('b2200000-0000-4000-8000-000000000003','a2200000-0000-4000-8000-000000000001','CI R2 disabled','employee','member','disabled',NULL),
('b2200000-0000-4000-8000-000000000004','a2200000-0000-4000-8000-000000000001','CI R2 member','employee','member','active','{"photos":false}');
INSERT INTO public.sites(id,organization_id,name) VALUES
('c2200000-0000-4000-8000-000000000001','a2200000-0000-4000-8000-000000000001','CI site A'),
('c2200000-0000-4000-8000-000000000002','a2200000-0000-4000-8000-000000000002','CI site B');
INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
('site-photos','a2200000-0000-4000-8000-000000000001/b2200000-0000-4000-8000-000000000001/ci-r2-old.jpg','{"size":1000000000}'),
('site-photos','a2200000-0000-4000-8000-000000000002/b2200000-0000-4000-8000-000000000002/ci-unknown.jpg','{}');
DO $$ BEGIN
 IF has_schema_privilege('authenticated','r2_private','USAGE') OR has_schema_privilege('anon','r2_private','USAGE')
 OR has_table_privilege('service_role','r2_private.media_objects','UPDATE')
 OR has_function_privilege('authenticated','public.r2_reserve_media(uuid,uuid,uuid,uuid,text,bigint,text,text)','EXECUTE')
 OR has_function_privilege('anon','public.r2_transition_media(uuid,uuid,text,bigint,text,boolean)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.r2_reserve_media(uuid,uuid,uuid,uuid,text,bigint,text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'R2 private ACL regression'; END IF;
END $$;
SET LOCAL ROLE service_role;
DO $$
DECLARE a uuid:='a2200000-0000-4000-8000-000000000001'; b uuid:='a2200000-0000-4000-8000-000000000002';
 actor uuid:='b2200000-0000-4000-8000-000000000001'; actor_b uuid:='b2200000-0000-4000-8000-000000000002';
 id uuid:='d2200000-0000-4000-8000-000000000001'; id2 uuid:='d2200000-0000-4000-8000-000000000002'; sha text:=repeat('a',64); j jsonb;
BEGIN
 BEGIN PERFORM public.r2_reserve_media(id,b,actor,NULL,'receipt',10,'image/jpeg',sha); RAISE EXCEPTION 'foreign actor accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.r2_reserve_media(id,a,'b2200000-0000-4000-8000-000000000003',NULL,'receipt',10,'image/jpeg',sha); RAISE EXCEPTION 'disabled actor accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.r2_reserve_media(id,a,'b2200000-0000-4000-8000-000000000004','c2200000-0000-4000-8000-000000000001','site_photo',10,'image/jpeg',sha); RAISE EXCEPTION 'disabled feature accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.r2_reserve_media(id,a,actor,'c2200000-0000-4000-8000-000000000002','site_photo',10,'image/jpeg',sha); RAISE EXCEPTION 'foreign site accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.r2_reserve_media(id,b,actor_b,NULL,'receipt',10,'image/jpeg',sha); RAISE EXCEPTION 'unknown existing storage accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 j:=public.r2_reserve_media(id,a,actor,NULL,'receipt',1000000000,'image/jpeg',sha);
 IF j->>'state'<>'reserved' OR j->>'object_key'<>(a::text||'/'||actor::text||'/r2/'||id::text) THEN RAISE EXCEPTION 'bad reserve %',j; END IF;
 IF public.r2_reserve_media(id,a,actor,NULL,'receipt',1000000000,'image/jpeg',sha)<>j THEN RAISE EXCEPTION 'reserve not idempotent'; END IF;
 BEGIN PERFORM public.r2_reserve_media(id,a,actor,NULL,'receipt',999,'image/jpeg',sha); RAISE EXCEPTION 'reservation modified'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.r2_reserve_media(id2,a,actor,NULL,'receipt',1,'image/jpeg',sha); RAISE EXCEPTION 'quota exceeded'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.r2_transition_media(id,b,'claim'); RAISE EXCEPTION 'cross-team transition'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF public.r2_transition_media(id,a,'claim')->>'state'<>'writing' THEN RAISE EXCEPTION 'claim failed'; END IF;
 BEGIN PERFORM public.r2_transition_media(id,a,'claim'); RAISE EXCEPTION 'second claim'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.r2_transition_media(id,a,'cancel_unclaimed'); RAISE EXCEPTION 'released ambiguous write'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.r2_transition_media(id,a,'stored',999,sha); RAISE EXCEPTION 'wrong size finalized'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.r2_transition_media(id,a,'stored',1000000000,repeat('b',64)); RAISE EXCEPTION 'wrong digest finalized'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF public.r2_transition_media(id,a,'stored',1000000000,sha)->>'state'<>'stored' THEN RAISE EXCEPTION 'verified write failed'; END IF;
 IF public.r2_transition_media(id,a,'begin_delete')->>'state'<>'delete_pending' THEN RAISE EXCEPTION 'begin delete failed'; END IF;
 BEGIN PERFORM public.r2_transition_media(id,a,'confirm_deleted'); RAISE EXCEPTION 'unverified delete released quota'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.r2_reserve_media(id2,a,actor,NULL,'receipt',1,'image/jpeg',sha); RAISE EXCEPTION 'pending deletion freed capacity'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2200000-0000-4000-8000-000000000001',true);
DO $$ DECLARE j jsonb:=public.current_team_storage_usage(); BEGIN
 IF j->>'used_bytes'<>'2000000000' OR j->>'reserved_bytes'<>'0' OR j->>'r2_bytes'<>'1000000000'
 OR j->>'pending_delete_count'<>'1' OR j->>'object_count'<>'2' THEN RAISE EXCEPTION 'incorrect current-team usage %',j; END IF;
 BEGIN PERFORM public.r2_transition_media('d2200000-0000-4000-8000-000000000001','a2200000-0000-4000-8000-000000000001','confirm_deleted',NULL,NULL,true); RAISE EXCEPTION 'browser released quota'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','b2200000-0000-4000-8000-000000000002',true);
DO $$ DECLARE j jsonb:=public.current_team_storage_usage(); BEGIN
 IF j->>'r2_bytes'<>'0' OR j->>'used_bytes'<>'0' OR j->>'unknown_size_count'<>'1' THEN RAISE EXCEPTION 'foreign usage leaked %',j; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ DECLARE a uuid:='a2200000-0000-4000-8000-000000000001'; actor uuid:='b2200000-0000-4000-8000-000000000001';
 id uuid:='d2200000-0000-4000-8000-000000000001'; id2 uuid:='d2200000-0000-4000-8000-000000000002'; sha text:=repeat('a',64);
BEGIN
 IF public.r2_transition_media(id,a,'confirm_deleted',NULL,NULL,true)->>'state'<>'released' THEN RAISE EXCEPTION 'verified delete failed'; END IF;
 IF public.r2_reserve_media(id2,a,actor,NULL,'receipt',1000000000,'image/jpeg',sha)->>'state'<>'reserved' THEN RAISE EXCEPTION 'verified deletion did not free quota'; END IF;
 BEGIN PERFORM public.r2_reserve_media(id,a,actor,NULL,'receipt',1000000000,'image/jpeg',sha); RAISE EXCEPTION 'released object key reused'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b2200000-0000-4000-8000-000000000001',true);
DO $$ DECLARE j jsonb:=public.current_team_storage_usage(); BEGIN
 IF j->>'used_bytes'<>'1000000000' OR j->>'reserved_bytes'<>'1000000000' OR j->>'reservation_count'<>'1'
 OR j->>'object_count'<>'1' THEN RAISE EXCEPTION 'reservation counted as physical file or omitted %',j; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT public.r2_transition_media('d2200000-0000-4000-8000-000000000002','a2200000-0000-4000-8000-000000000001','cancel_unclaimed');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM r2_private.media_objects WHERE state<>'released')<>0 THEN RAISE EXCEPTION 'unclaimed cancel did not release'; END IF;
END $$;
ROLLBACK;
