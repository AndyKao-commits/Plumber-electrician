#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 5432 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || { echo 'Only the ephemeral CI service is allowed'; exit 1; }
unset PGSERVICE PGSERVICEFILE PGHOSTADDR DATABASE_URL PGOPTIONS
cd "$(dirname "$0")/../.."
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
psql -X -v ON_ERROR_STOP=1 -A -t > "$tmp" <<'SQL'
SELECT coalesce(jsonb_agg(jsonb_build_object(
 'role',pg_get_userbyid(d.defaclrole),'schema',coalesce(n.nspname,'GLOBAL'),
 'kind',d.defaclobjtype,'acl',d.defaclacl::text)), '[]')
FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace
WHERE n.nspname IN ('public','private') OR d.defaclnamespace=0;
SQL
node --input-type=module - "$tmp" <<'JS'
import {readFileSync} from 'node:fs'
const expected=JSON.parse(readFileSync('supabase/schema/security_inventory.json','utf8')).default_acl
const actual=JSON.parse(readFileSync(process.argv[2],'utf8'))
function normalize(rows) {
  return rows.map(row=>{
    const {role,schema,kind,acl}=row
    if(typeof acl!=='string'||!/^\{.*\}$/.test(acl))throw new Error('Unsupported default ACL')
    return JSON.stringify([role,schema,kind,acl.slice(1,-1).split(',').sort()])
  }).sort()
}
const e=normalize(expected),a=normalize(actual)
const missing=e.filter(x=>!a.includes(x)),unexpected=a.filter(x=>!e.includes(x))
console.log(JSON.stringify({defaultAclExpected:e.length,defaultAclActual:a.length,missing,unexpected},null,2))
if(missing.length||unexpected.length)process.exitCode=1
JS
psql -X -v ON_ERROR_STOP=1 <<'SQL'
DO $platform$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_publication_tables WHERE schemaname IN ('public','private')) THEN
   RAISE EXCEPTION 'Unexpected application publication';
 END IF;
 IF EXISTS (SELECT 1 FROM pg_trigger g JOIN pg_class c ON c.oid=g.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=g.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace WHERE n.nspname NOT IN ('public','private','pg_catalog','information_schema') AND pn.nspname IN ('public','private') AND NOT g.tgisinternal) THEN
   RAISE EXCEPTION 'Unexpected managed-schema application trigger';
 END IF;
 IF to_regprocedure('cron.schedule(text,text,text)') IS NULL THEN RAISE EXCEPTION 'Missing pg_cron scheduling prerequisite'; END IF;
END $platform$;
-- Check registration using the exact verified command, never activate a persistent job.
BEGIN;
SELECT cron.schedule('attendance-auto-close-taipei','0 16 * * *','select private.auto_close_expired_attendance();');
DO $cron$
BEGIN
 IF (SELECT count(*) FROM cron.job WHERE jobname='attendance-auto-close-taipei' AND schedule='0 16 * * *' AND username='postgres' AND database='postgres' AND active AND command='select private.auto_close_expired_attendance();')<>1 THEN
   RAISE EXCEPTION 'Automatic attendance close schedule mismatch';
 END IF;
END $cron$;
ROLLBACK;
SQL
echo 'Platform ACL and automatic attendance schedule registration verified in isolated CI'
