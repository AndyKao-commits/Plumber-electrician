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

process.stdout.write(
  '-- Canonical workspace identity migration candidate. Apply in one transaction.\n' +
  '-- Requires the coordinated release procedure before any hosted application.\n\n' +
  body + '\n',
)
