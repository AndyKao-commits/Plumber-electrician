-- Evidence for copy-only migration, not an authorization or provider pointer.
-- No real keys, source identifiers or business data in this migration.
BEGIN;
CREATE TABLE r2_private.legacy_copies (
  source_id uuid NOT NULL,
  source_version text NOT NULL,
  source_name text NOT NULL,
  source_updated_at timestamptz NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size BETWEEN 1 AND 15728640),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp','image/heic','image/heif')),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  object_key text NOT NULL UNIQUE,
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(source_id,source_version),
  CHECK(object_key=split_part(source_name,'/',1)||'/'||split_part(source_name,'/',2)||'/legacy/'||source_id::text||'/'||sha256),
  CHECK(split_part(source_name,'/',1) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  CHECK(split_part(source_name,'/',2) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
);
ALTER TABLE r2_private.legacy_copies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON r2_private.legacy_copies FROM PUBLIC,anon,authenticated,service_role;

-- The database operator records verified copy evidence from the transfer job.
-- The original catalog must still match the captured source snapshot.
-- This intentionally does not grant browser or service-role execution.
CREATE FUNCTION r2_private.record_legacy_copy(
 p_id uuid,p_version text,p_name text,p_updated_at timestamptz,p_bytes bigint,
 p_type text,p_hash text,p_key text
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.id=p_id
   AND o.bucket_id='site-photos' AND NOT o.is_delete_marker
   AND o.version::text=p_version AND o.name=p_name AND o.updated_at=p_updated_at
   AND o.metadata->>'size'=p_bytes::text AND o.metadata->>'mimetype'=p_type) THEN
   RAISE EXCEPTION 'source catalog snapshot changed' USING ERRCODE='22023';
 END IF;
 INSERT INTO r2_private.legacy_copies(source_id,source_version,source_name,source_updated_at,byte_size,content_type,sha256,object_key)
 VALUES(p_id,p_version,p_name,p_updated_at,p_bytes,p_type,p_hash,p_key)
 ON CONFLICT(source_id,source_version) DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM r2_private.legacy_copies c WHERE c.source_id=p_id AND c.source_version=p_version
  AND c.source_name=p_name AND c.source_updated_at=p_updated_at AND c.byte_size=p_bytes
  AND c.content_type=p_type AND c.sha256=p_hash AND c.object_key=p_key) THEN
   RAISE EXCEPTION 'verified copy evidence conflict' USING ERRCODE='22023';
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION r2_private.record_legacy_copy(uuid,text,text,timestamptz,bigint,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
