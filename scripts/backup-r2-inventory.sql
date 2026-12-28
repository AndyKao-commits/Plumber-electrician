-- Operator-only, one read-only catalog snapshot. Never exposes an app RPC.
-- Only the final R2 provider mode is supported.
SELECT jsonb_build_object(
  'mode', (SELECT mode FROM r2_private.provider_mode WHERE singleton),
  'unresolved', (SELECT count(*) FROM r2_private.media_objects
    WHERE state NOT IN ('stored','released'))
    + (SELECT count(*) FROM r2_private.legacy_copies
    WHERE state NOT IN ('active','released')),
  'legacy_storage', (SELECT count(*) FROM storage.objects WHERE bucket_id='site-photos'),
  'other_storage', (SELECT count(*) FROM storage.objects WHERE bucket_id<>'site-photos'),
  'objects', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY object_key) FROM (
    SELECT object_key, byte_size, sha256, content_type, updated_at::text AS revision
    FROM r2_private.media_objects WHERE state='stored'
    UNION ALL
    SELECT object_key, byte_size, sha256, content_type,
      source_version || '/' || verified_at::text AS revision
    FROM r2_private.legacy_copies WHERE state='active'
  ) t), '[]'::jsonb)
);
