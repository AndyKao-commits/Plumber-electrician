-- Read-only operator inventory. Scope intentionally covers all known private
-- buckets, including the empty former site-photos bucket.
SELECT jsonb_build_object(
 'buckets',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'public',public,
   'type',type,'versioning_status',versioning_status) ORDER BY id) FROM storage.buckets),'[]'::jsonb),
 'objects',coalesce((SELECT jsonb_agg(jsonb_build_object('bucket',bucket_id,'key',name,
   'size',metadata->>'size','etag',metadata->>'eTag','type',metadata->>'mimetype',
   'revision',version,'updated_at',updated_at,'special',is_delete_marker OR is_versioned)
   ORDER BY bucket_id,name) FROM storage.objects),'[]'::jsonb)
);
