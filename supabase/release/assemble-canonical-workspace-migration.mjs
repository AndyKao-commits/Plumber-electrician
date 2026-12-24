import { readFileSync } from 'node:fs'

const fixtureDirectory = new URL('../tests/fixtures/', import.meta.url)
const entrypoint = 'canonical_workspace_session_candidate.sql'
const dependencies = [
  'canonical_cutover_preflight.sql',
  'canonical_team_export.sql',
  'canonical_attachment_export.sql',
]

const remaining = new Set(dependencies)
const loadFixture = (name) => readFileSync(new URL(name, fixtureDirectory), 'utf8').trimEnd()
const body = loadFixture(entrypoint).replace(/^\\ir ([^\s]+)[ \t]*$/gm, (_, name) => {
  if (!remaining.delete(name)) throw new Error(`Unexpected or duplicate SQL include: ${name}`)
  return `-- Begin ${name}\n${loadFixture(name)}\n-- End ${name}`
})

if (remaining.size) throw new Error(`Missing SQL includes: ${[...remaining].join(', ')}`)
if (/^[ \t]*\\/m.test(body)) throw new Error('Standalone migration contains a psql command')
if (/^[ \t]*(BEGIN|COMMIT|ROLLBACK)[ \t]*;/im.test(body)) {
  throw new Error('Standalone migration must use the calling transaction')
}

const beforeCutover = `-- Read the prerequisites only after excluding concurrent writers. The two
-- membership relations need ACCESS EXCLUSIVE for their foreign-key changes.
SET LOCAL lock_timeout = '3s';
LOCK TABLE public.organization_memberships, workspace_private.account_actors
 IN ACCESS EXCLUSIVE MODE NOWAIT;
LOCK TABLE auth.users, public.profiles, public.line_bind_codes,
 public.line_event_leases, public.line_flow_drafts,
 r2_private.legacy_copies, r2_private.media_objects
 IN SHARE ROW EXCLUSIVE MODE NOWAIT;

DO $release_isolation$
BEGIN
 IF current_setting('transaction_isolation') <> 'read committed' THEN
  RAISE EXCEPTION 'Canonical cutover requires READ COMMITTED' USING ERRCODE='55000';
 END IF;
END
$release_isolation$;

CREATE TEMP TABLE canonical_release_counts ON COMMIT DROP AS
SELECT (SELECT count(*) FROM auth.users) AS auth_users,
 (SELECT count(*) FROM public.organization_memberships) AS memberships;
`
const afterCutover = `-- Abort the same transaction if identity, membership, or ACL checks fail.
DO $release_check$
BEGIN
 IF (SELECT count(*) FROM auth.users) <>
      (SELECT auth_users FROM pg_temp.canonical_release_counts)
 OR (SELECT count(*) FROM public.organization_memberships) +
      (SELECT count(*) FROM workspace_private.candidate_cutover_membership_archive) <>
      (SELECT memberships FROM pg_temp.canonical_release_counts)
 OR 2 <> (
  SELECT count(*) FROM pg_catalog.pg_constraint
  WHERE confrelid='auth.users'::regclass AND contype='f' AND convalidated
    AND ((conrelid='public.organization_memberships'::regclass
          AND conname='organization_memberships_user_id_fkey')
      OR (conrelid='workspace_private.account_actors'::regclass
          AND conname='account_actors_account_id_fkey'))
 )
 OR public.candidate_runtime_contract() IS DISTINCT FROM 'canonical-v1'
 OR NOT has_function_privilege('service_role','public.candidate_runtime_contract()','EXECUTE')
 OR has_function_privilege('anon','public.candidate_runtime_contract()','EXECUTE')
 OR has_function_privilege('authenticated','public.candidate_runtime_contract()','EXECUTE')
 OR has_function_privilege('service_role','public.workspace_switch_target(uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'Canonical cutover final checks failed' USING ERRCODE='55000'; END IF;
END
$release_check$;
`

process.stdout.write(
  '-- Canonical workspace identity migration candidate. Apply in one transaction.\n' +
  '-- Requires the coordinated release procedure before any hosted application.\n\n' +
  beforeCutover + '\n' + body + '\n\n' + afterCutover,
)
