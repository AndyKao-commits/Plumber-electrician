-- CI-only Storage catalog fixture for PostgreSQL 17 image without Storage API migrations.
-- Never include in application migrations. No production objects/rows or credentials.
-- Only run through the guarded isolated GitHub Actions bootstrap.
BEGIN;
DO $guard$
BEGIN
 IF current_database() <> 'postgres' OR current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999
 OR current_user <> 'supabase_admin'
 OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname IN ('public','private') AND c.relkind IN ('r','p','v','m','S','f'))
 OR to_regclass('storage.objects') IS NOT NULL OR to_regclass('storage.buckets') IS NOT NULL
 OR to_regprocedure('storage.foldername(text)') IS NOT NULL
 THEN RAISE EXCEPTION 'Only the empty PG17 CI Storage fixture may be initialized'; END IF;
END $guard$;
-- Some PG-only images omit GoTrue's session catalog. This tiny CI-only
-- table supports SQL authorization tests; it does not mint or verify JWTs.
DO $session_fixture$
BEGIN
 IF to_regclass('auth.sessions') IS NULL THEN
  CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES auth.users(id),created_at timestamptz,not_after timestamptz);
  ALTER TABLE auth.sessions OWNER TO supabase_auth_admin;
  GRANT SELECT,INSERT,UPDATE,DELETE ON auth.sessions TO postgres;
 END IF;
END $session_fixture$;
CREATE TYPE storage.buckettype AS ENUM ('STANDARD','ANALYTICS','VECTOR');
CREATE TABLE storage.buckets (
 id text PRIMARY KEY, name text NOT NULL, owner uuid,
 created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
 public boolean DEFAULT false, avif_autodetection boolean DEFAULT false,
 file_size_limit bigint, allowed_mime_types text[], owner_id text,
 type storage.buckettype NOT NULL DEFAULT 'STANDARD',
 versioning_status text NOT NULL DEFAULT 'DISABLED',
 lifecycle_configuration jsonb, lifecycle_configuration_generation uuid,
 CHECK (versioning_status IN ('DISABLED','ENABLED','SUSPENDED')),
 CHECK (type='STANDARD' OR versioning_status='DISABLED'),
 CHECK ((lifecycle_configuration IS NULL)=(lifecycle_configuration_generation IS NULL)),
 CHECK (type='STANDARD' OR (lifecycle_configuration IS NULL AND lifecycle_configuration_generation IS NULL)),
 CHECK (lifecycle_configuration IS NULL OR (jsonb_typeof(lifecycle_configuration)='object' AND lifecycle_configuration ? 'rules'
   AND CASE WHEN jsonb_typeof(lifecycle_configuration->'rules')='array'
   THEN jsonb_array_length(lifecycle_configuration->'rules') BETWEEN 1 AND 1000 ELSE false END))
);
CREATE TABLE storage.objects (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 bucket_id text REFERENCES storage.buckets(id), name text, owner uuid,
 created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), last_accessed_at timestamptz DEFAULT now(),
 metadata jsonb, path_tokens text[] GENERATED ALWAYS AS (string_to_array(name,'/')) STORED,
 version text, owner_id text, user_metadata jsonb, archived_at timestamptz,
 is_delete_marker boolean NOT NULL DEFAULT false, is_versioned boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX ci_objects_bucket_name_unique ON storage.objects(bucket_id,name) WHERE NOT is_versioned;
CREATE FUNCTION storage.foldername(name text) RETURNS text[]
 LANGUAGE plpgsql IMMUTABLE AS $function$
DECLARE _parts text[];
BEGIN
 SELECT string_to_array(name, '/') INTO _parts;
 RETURN _parts[1 : array_length(_parts,1) - 1];
END
$function$;
ALTER TYPE storage.buckettype OWNER TO supabase_storage_admin;
ALTER TABLE storage.buckets OWNER TO supabase_storage_admin;
ALTER TABLE storage.objects OWNER TO supabase_storage_admin;
ALTER FUNCTION storage.foldername(text) OWNER TO supabase_storage_admin;
ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON storage.buckets,storage.objects FROM PUBLIC,anon,authenticated,service_role,postgres;
GRANT SELECT,INSERT,UPDATE,DELETE ON storage.buckets,storage.objects TO anon,authenticated;
GRANT ALL PRIVILEGES ON storage.buckets,storage.objects TO service_role;
GRANT ALL PRIVILEGES ON storage.buckets,storage.objects TO postgres WITH GRANT OPTION;
GRANT USAGE ON SCHEMA storage TO postgres,anon,authenticated,service_role;
COMMIT;
