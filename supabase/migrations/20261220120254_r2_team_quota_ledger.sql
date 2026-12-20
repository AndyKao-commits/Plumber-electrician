-- R2 phase 2: private, conservative quota ledger. No upload endpoint or
-- existing Storage policy changes. Legacy Storage remains authoritative.
BEGIN;
CREATE SCHEMA r2_private;
REVOKE ALL ON SCHEMA r2_private FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA r2_private TO service_role;

-- Updating the per-team lock row serializes concurrent reservations even at
-- REPEATABLE READ (a conflicting transaction fails instead of oversubscribing).
CREATE TABLE r2_private.team_quota_lock (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 0
);
CREATE TABLE r2_private.media_objects (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL, -- historical owner; account deletion must not orphan quota
  site_id uuid, -- association is validated at reservation; purge integration is a cutover gate
  purpose text NOT NULL CHECK (purpose IN ('site_photo','line_photo','receipt')),
  object_key text NOT NULL UNIQUE,
  content_type text NOT NULL CHECK(content_type IN ('image/jpeg','image/png','image/webp')),
  byte_size bigint NOT NULL CHECK(byte_size BETWEEN 1 AND 2000000000),
  sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
  state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','writing','stored','delete_pending','released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK(object_key = organization_id::text || '/' || actor_id::text || '/r2/' || id::text),
  CHECK(purpose <> 'site_photo' OR site_id IS NOT NULL)
);
CREATE INDEX r2_media_quota_idx ON r2_private.media_objects(organization_id,state) INCLUDE(byte_size) WHERE state <> 'released';
ALTER TABLE r2_private.team_quota_lock ENABLE ROW LEVEL SECURITY;
ALTER TABLE r2_private.media_objects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON r2_private.team_quota_lock,r2_private.media_objects FROM PUBLIC,anon,authenticated,service_role;

-- Read only the legacy catalog. Missing sizes fail closed for new R2 reservations.
-- Personal account covers remain outside the team quota, as before.
CREATE FUNCTION r2_private.team_usage(p_org uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp
AS $$
 WITH legacy AS (
   SELECT coalesce(sum(CASE WHEN o.metadata->>'size' ~ '^[0-9]{1,15}$'
       THEN (o.metadata->>'size')::numeric END),0) AS used,
     count(*) AS objects,
     count(*) FILTER (WHERE NOT coalesce(o.metadata->>'size' ~ '^[0-9]{1,15}$',false)) AS unknown
   FROM storage.objects o WHERE o.bucket_id='site-photos'
     AND o.name LIKE p_org::text || '/%' AND NOT o.is_delete_marker
 ), r2 AS (
   SELECT coalesce(sum(byte_size) FILTER (WHERE state IN ('stored','delete_pending')),0) AS used,
     coalesce(sum(byte_size) FILTER (WHERE state IN ('reserved','writing')),0) AS reserved,
     count(*) FILTER (WHERE state IN ('stored','delete_pending')) AS objects,
     count(*) FILTER (WHERE state IN ('reserved','writing')) AS reservations,
     count(*) FILTER (WHERE state='writing') AS unresolved,
     count(*) FILTER (WHERE state='delete_pending') AS pending_delete
   FROM r2_private.media_objects WHERE organization_id=p_org AND state<>'released'
 )
 SELECT jsonb_build_object('organization_id',p_org,
   'used_bytes',(legacy.used+r2.used)::text,'object_count',legacy.objects+r2.objects,
   'unknown_size_count',legacy.unknown,'quota_bytes','2000000000',
   'legacy_bytes',legacy.used::text,'r2_bytes',r2.used::text,
   'reserved_bytes',r2.reserved::text,'reservation_count',r2.reservations,
   'unresolved_upload_count',r2.unresolved,'pending_delete_count',r2.pending_delete)
 FROM legacy CROSS JOIN r2;
$$;
REVOKE ALL ON FUNCTION r2_private.team_usage(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the existing authenticated aggregate RPC contract and derive its
-- organization from the current actor, never from a caller-provided team ID.
CREATE OR REPLACE FUNCTION workspace_private.current_team_storage_usage()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
DECLARE v_org uuid:=public.current_user_org_id();
BEGIN
 IF auth.uid() IS NULL OR v_org IS NULL THEN
   RAISE EXCEPTION '尚未登入或帳號未啟用' USING ERRCODE='42501';
 END IF;
 RETURN r2_private.team_usage(v_org);
END $$;

-- Server-side callers must first verify the web JWT or LINE actor. Then this
-- function independently checks the actor's actual membership, feature and site.
CREATE FUNCTION r2_private.assert_actor(p_actor uuid,p_org uuid,p_site uuid,p_purpose text)
RETURNS void LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE p public.profiles%ROWTYPE; v_feature text; v_privileged boolean;
BEGIN
 SELECT * INTO p FROM public.profiles WHERE id=p_actor AND organization_id=p_org
    AND account_status='active' AND NOT must_change_password;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.organization_memberships m
     WHERE m.user_id=workspace_private.account_for(p_actor) AND m.organization_id=p_org) THEN
   RAISE EXCEPTION '無有效團隊成員資格' USING ERRCODE='42501';
 END IF;
 v_feature:=CASE WHEN p_purpose='receipt' THEN 'expenses' ELSE 'photos' END;
 v_privileged:=p.role::text IN ('boss','owner') OR coalesce(p.access_template='owner',false);
 IF NOT v_privileged AND NOT (CASE
     WHEN jsonb_typeof(p.permission_overrides->v_feature)='boolean' THEN (p.permission_overrides->>v_feature)::boolean
     WHEN jsonb_typeof(p.features->v_feature)='boolean' THEN (p.features->>v_feature)::boolean
     ELSE true END) THEN
   RAISE EXCEPTION '無檔案上傳權限' USING ERRCODE='42501';
 END IF;
 IF (p_purpose='site_photo' AND p_site IS NULL) OR (p_site IS NOT NULL AND (
     NOT EXISTS(SELECT 1 FROM public.sites s WHERE s.id=p_site AND s.organization_id=p_org)
     OR (NOT v_privileged AND NOT coalesce(p.access_template='admin',false) AND p.role::text<>'admin'
         AND EXISTS(SELECT 1 FROM public.site_members m WHERE m.organization_id=p_org)
         AND NOT EXISTS(SELECT 1 FROM public.site_members m WHERE m.organization_id=p_org AND m.site_id=p_site AND m.user_id=p_actor)))) THEN
   RAISE EXCEPTION '無權存取此工地' USING ERRCODE='42501';
 END IF;
END $$;
REVOKE ALL ON FUNCTION r2_private.assert_actor(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION r2_private.reserve_media(p_id uuid,p_org uuid,p_actor uuid,p_site uuid,p_purpose text,p_bytes bigint,p_type text,p_sha256 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v r2_private.media_objects%ROWTYPE; u jsonb;
BEGIN
 IF p_id IS NULL OR p_org IS NULL OR p_actor IS NULL OR p_purpose IS NULL OR p_purpose NOT IN ('site_photo','line_photo','receipt')
    OR p_bytes IS NULL OR p_bytes NOT BETWEEN 1 AND 2000000000 OR p_type IS NULL OR p_type NOT IN ('image/jpeg','image/png','image/webp')
    OR p_sha256 IS NULL OR p_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION '檔案預留參數無效' USING ERRCODE='22023';
 END IF;
 PERFORM r2_private.assert_actor(p_actor,p_org,p_site,p_purpose);
 INSERT INTO r2_private.team_quota_lock(organization_id) VALUES(p_org) ON CONFLICT DO NOTHING;
 UPDATE r2_private.team_quota_lock SET revision=revision+1 WHERE organization_id=p_org;
 SELECT * INTO v FROM r2_private.media_objects WHERE id=p_id;
 IF FOUND THEN
   IF v.organization_id<>p_org OR v.actor_id<>p_actor OR v.site_id IS DISTINCT FROM p_site
       OR v.purpose<>p_purpose OR v.byte_size<>p_bytes OR v.content_type<>p_type OR v.sha256<>p_sha256
       OR v.state='released' THEN
     RAISE EXCEPTION '檔案操作識別碼衝突' USING ERRCODE='22023';
   END IF;
   RETURN to_jsonb(v);
 END IF;
 u:=r2_private.team_usage(p_org);
 IF (u->>'unknown_size_count')::bigint>0 THEN RAISE EXCEPTION '現有檔案大小尚未確認，暫停新增 R2 檔案' USING ERRCODE='22023'; END IF;
 IF (u->>'used_bytes')::numeric+(u->>'reserved_bytes')::numeric+p_bytes>2000000000 THEN
   RAISE EXCEPTION '團隊儲存空間不足，請先清理檔案' USING ERRCODE='22023';
 END IF;
 INSERT INTO r2_private.media_objects(id,organization_id,actor_id,site_id,purpose,object_key,byte_size,content_type,sha256)
 VALUES(p_id,p_org,p_actor,p_site,p_purpose,p_org::text||'/'||p_actor::text||'/r2/'||p_id::text,p_bytes,p_type,p_sha256)
 RETURNING * INTO v;
 RETURN to_jsonb(v);
END $$;

-- Single-use claim before PUT; writing is deliberately never timed out or
-- released automatically. A delayed/uncertain PUT must keep its quota.
-- Delete transitions are only for a trusted future coordinator that has
-- checked all business references and verified R2 absence. Not a client API.
CREATE FUNCTION r2_private.transition_media(p_id uuid,p_org uuid,p_action text,p_observed_bytes bigint DEFAULT NULL,
  p_observed_sha256 text DEFAULT NULL,p_confirmed_missing boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v r2_private.media_objects%ROWTYPE; v_next text;
BEGIN
 SELECT * INTO v FROM r2_private.media_objects WHERE id=p_id AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION '找不到此團隊檔案' USING ERRCODE='42501'; END IF;
 CASE p_action
 WHEN 'claim' THEN
   IF v.state='reserved' THEN
     PERFORM r2_private.assert_actor(v.actor_id,v.organization_id,v.site_id,v.purpose);
     v_next:='writing';
   END IF;
 WHEN 'stored' THEN
   IF v.state='writing' AND p_observed_bytes=v.byte_size AND p_observed_sha256=v.sha256 THEN v_next:='stored'; END IF;
 WHEN 'cancel_unclaimed' THEN
   IF v.state='reserved' THEN v_next:='released'; END IF;
 WHEN 'begin_delete' THEN
   IF v.state='stored' THEN v_next:='delete_pending'; END IF;
 WHEN 'confirm_deleted' THEN
   IF v.state='delete_pending' AND p_confirmed_missing IS TRUE THEN v_next:='released'; END IF;
 ELSE NULL;
 END CASE;
 IF v_next IS NULL THEN RAISE EXCEPTION '檔案狀態或驗證結果不符，保留容量' USING ERRCODE='22023'; END IF;
 UPDATE r2_private.media_objects SET state=v_next,updated_at=clock_timestamp() WHERE id=v.id RETURNING * INTO v;
 RETURN to_jsonb(v);
END $$;

-- Only the server service role can invoke these non-exposed-schema functions
-- via invoker wrappers. No anonymous/authenticated execution or table access.
CREATE FUNCTION public.r2_reserve_media(p_id uuid,p_org uuid,p_actor uuid,p_site uuid,p_purpose text,p_bytes bigint,p_type text,p_sha256 text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT r2_private.reserve_media(p_id,p_org,p_actor,p_site,p_purpose,p_bytes,p_type,p_sha256);
$$;
CREATE FUNCTION public.r2_transition_media(p_id uuid,p_org uuid,p_action text,p_observed_bytes bigint DEFAULT NULL,
 p_observed_sha256 text DEFAULT NULL,p_confirmed_missing boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT r2_private.transition_media(p_id,p_org,p_action,p_observed_bytes,p_observed_sha256,p_confirmed_missing);
$$;
REVOKE ALL ON FUNCTION r2_private.reserve_media(uuid,uuid,uuid,uuid,text,bigint,text,text),
 r2_private.transition_media(uuid,uuid,text,bigint,text,boolean),
 public.r2_reserve_media(uuid,uuid,uuid,uuid,text,bigint,text,text),
 public.r2_transition_media(uuid,uuid,text,bigint,text,boolean)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION r2_private.reserve_media(uuid,uuid,uuid,uuid,text,bigint,text,text),
 r2_private.transition_media(uuid,uuid,text,bigint,text,boolean),
 public.r2_reserve_media(uuid,uuid,uuid,uuid,text,bigint,text,text),
 public.r2_transition_media(uuid,uuid,text,bigint,text,boolean) TO service_role;
COMMIT;
