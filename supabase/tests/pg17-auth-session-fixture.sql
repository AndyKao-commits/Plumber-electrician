-- CI-only Auth catalog stand-in for the bare PG17 image without GoTrue migrations.
-- No production data, real sessions, token minting, or application migrations.
-- The real Auth API (issuance/refresh/revocation) still requires separate testing.
BEGIN;
DO $guard$
BEGIN
 IF current_database() <> 'postgres' OR current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999
 OR current_user <> 'supabase_admin'
 OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname IN ('public','private') AND c.relkind IN ('r','p','v','m','S','f'))
 OR to_regclass('auth.users') IS NULL OR to_regclass('auth.sessions') IS NOT NULL
 OR EXISTS(SELECT 1 FROM auth.users)
 THEN RAISE EXCEPTION 'Only the empty PG17 CI Auth session fixture may be initialized'; END IF;
END $guard$;
-- Only the session and factor fields needed for CI, checked against the hosted schema.
CREATE TABLE auth.sessions (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 created_at timestamptz,
 updated_at timestamptz,
 not_after timestamptz,
 aal text DEFAULT 'aal1',
 factor_id uuid
);
CREATE TABLE auth.mfa_factors (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 status text NOT NULL, factor_type text NOT NULL
);
ALTER TABLE auth.mfa_factors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON auth.mfa_factors FROM PUBLIC,anon,authenticated,service_role,postgres;
GRANT SELECT,INSERT,UPDATE,DELETE ON auth.mfa_factors TO postgres;
ALTER TABLE auth.sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON auth.sessions FROM PUBLIC,anon,authenticated,service_role,postgres;
GRANT SELECT,INSERT,UPDATE,DELETE ON auth.sessions TO postgres;
-- Some bare images include auth.jwt(), others do not. Keep real helpers intact.
DO $jwt$
BEGIN
 IF to_regprocedure('auth.jwt()') IS NULL THEN
  EXECUTE $definition$
   CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
   AS $body$ SELECT coalesce(nullif(current_setting('request.jwt.claim',true),''),
   nullif(current_setting('request.jwt.claims',true),''))::jsonb $body$
  $definition$;
  REVOKE ALL ON FUNCTION auth.jwt() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION auth.jwt() TO postgres,anon,authenticated,service_role;
 END IF;
END $jwt$;
GRANT USAGE ON SCHEMA auth TO postgres;
COMMIT;
