import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync('dist/sw.js', 'utf8')
const manifest = JSON.parse(readFileSync('dist/manifest.webmanifest', 'utf8'))
const calls = []
const workbox = new Proxy({}, { get: (_, key) => (...args) => { calls.push({ key, args }) } })
const self = { location: { href: 'https://fixture.invalid/sw.js' }, skipWaiting() {}, addEventListener() {} }
const context = vm.createContext({ self, console, URL, importScripts: (...urls) => {
  assert.deepEqual(urls, ['/push-notifications.js'], 'Only the phone notification handler may be imported')
} })
context.define = (deps, factory) => {
  if (typeof deps === 'string') throw new Error('Unexpected named service worker module')
  factory(...deps.map(dep => dep === 'exports' ? {} : workbox))
}
vm.runInContext(source, context, { timeout: 1000 })
const precache = calls.find(c => c.key === 'precacheAndRoute')
assert.ok(precache, 'Expected Workbox precache manifest')
const entries = precache.args[0]
assert.ok(Array.isArray(entries) && entries.length > 0, 'Static precache must exist')
for (const entry of entries) {
  const url = typeof entry === 'string' ? entry : entry.url
  // The PWA plugin also precaches its own installation manifest.
  if (url !== 'manifest.webmanifest') {
    assert.match(url, /\.(?:js|css|svg|woff2?|ico)(?:\?.*)?$/i, 'Only static assets may be precached')
  }
  assert.ok(!/^https?:\/\//i.test(url), 'External URLs must not be precached')
}
assert.ok(entries.some(e => /\.js$/.test(typeof e === 'string' ? e : e.url)), 'JS precache required')
assert.ok(!calls.some(c => ['registerRoute', 'createHandlerBoundToURL', 'NavigationRoute', 'BackgroundSyncPlugin', 'Queue'].includes(String(c.key))), 'Runtime route or background sync is not permitted')
assert.doesNotMatch(source, /BackgroundSyncPlugin|workbox-background-sync|addEventListener\s*\(\s*['"]sync['"]/)
assert.equal(manifest.display, 'standalone')
assert.ok(manifest.start_url && manifest.icons?.length, 'PWA install metadata required')
console.log('Online-only Service Worker verified: ' + entries.length + ' static precache entries, no runtime routes; manifest present.')
