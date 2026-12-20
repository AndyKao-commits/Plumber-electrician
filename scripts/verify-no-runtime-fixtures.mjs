import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Source-level guard: test fixtures are not an alternate production database.
function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? files(path) : [path]
  })
}

assert.ok(!existsSync('src/lib/localDb.ts'), 'Legacy runtime localDb must stay retired')
assert.ok(!existsSync('src/lib/workspacePreviewTeams.ts'), 'Fake team switching must stay retired')
assert.ok(existsSync('src/testFixtures/localDb.ts'), 'Keep the synthetic regression fixture')
const banned = /\b(?:localDb|workspacePreviewTeams|VITE_ENABLE_DEMO|isDemoMode|loginAs)\b|testFixtures[\/\\]|local-receipt:/
const runtime = files('src').filter(path => /\.(?:ts|tsx|js|jsx)$/.test(path) && !/\.test\.[jt]sx?$/.test(path) && !path.startsWith('src/testFixtures/'))
for (const path of runtime) {
  assert.ok(!banned.test(readFileSync(path, 'utf8')), 'Runtime must not depend on fake business data: ' + path)
}
console.log('Runtime fixture isolation verified for ' + runtime.length + ' source files.')
