-- CI synthetic database only. No business row contents are emitted.
-- Count and hash every ordinary table's rows in all seven backup schemas.
-- Exclude partitions as their rows are included in the partitioned parent.
SET TIME ZONE 'UTC';
SET datestyle TO ISO, YMD;
SELECT format(
 'SELECT %L, count(*), md5(coalesce(string_agg(row_hash, '','' ORDER BY row_hash),'''')) FROM (SELECT md5(to_jsonb(t)::text) AS row_hash FROM %I.%I t) s;',
 n.nspname||'.'||c.relname,n.nspname,c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname IN ('public','private','workspace_private','r2_private','auth','storage','supabase_migrations')
 AND c.relkind IN ('r','p') AND NOT c.relispartition
ORDER BY n.nspname,c.relname
\gexec
-- A schema dump does not preserve database-level ownership, which controls
-- implicit pg_database_owner membership and thus public CREATE privileges.
SELECT 'database_owner',pg_get_userbyid(datdba)
FROM pg_database WHERE datname=current_database();
-- Verify effective schema permissions across the platform roles, including
-- default ACLs which can differ when public is reconstructed from template0.
SELECT n.nspname,r.rolname,has_schema_privilege(r.oid,n.oid,'USAGE'),has_schema_privilege(r.oid,n.oid,'CREATE')
FROM pg_namespace n CROSS JOIN pg_roles r
WHERE n.nspname IN ('public','private','workspace_private','r2_private','auth','storage','supabase_migrations')
 AND r.rolname IN ('anon','authenticated','service_role','postgres')
ORDER BY n.nspname,r.rolname;
