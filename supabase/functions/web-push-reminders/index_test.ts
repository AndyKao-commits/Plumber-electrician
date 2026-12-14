const assert = {
  equal(actual: unknown, expected: unknown) {
    if (actual !== expected) throw new Error(`Expected ${expected}, received ${actual}`)
  },
  deepEqual(actual: unknown, expected: unknown) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Unexpected response shape')
  },
}
import { handleRequest } from './index.ts'

function request(body: unknown, authorization?: string) {
  return new Request('https://fixture.invalid/web-push-reminders', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(authorization ? { authorization } : {}) },
    body: JSON.stringify(body),
  })
}

Deno.test('public config contains only a public key and cannot trigger a push', async () => {
  const keys = ['WEB_PUSH_ENABLED','WEB_PUSH_PUBLIC_KEY','WEB_PUSH_PRIVATE_KEY','WEB_PUSH_SUBJECT','WEB_PUSH_CRON_SECRET']
  const old = keys.map(key => Deno.env.get(key))
  try {
    const values = ['true','fixture-public','fixture-private','https://example.test','fixture-cron-secret-at-least-32-characters']
    keys.forEach((key, i) => Deno.env.set(key, values[i]))
    const response = await handleRequest(request({ action: 'config' }))
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { enabled: true, publicKey: 'fixture-public' })
    assert.equal((await handleRequest(request({ action: 'send' }))).status, 401)
    assert.equal((await handleRequest(request(null))).status, 401)
    assert.equal((await handleRequest(request('send'))).status, 401)
    assert.equal((await handleRequest(request({}, 'Bearer wrong-secret'))).status, 401)
    Deno.env.set('WEB_PUSH_ENABLED','false')
    const disabled = await handleRequest(request({ action: 'config' }))
    assert.deepEqual(await disabled.json(), { enabled: false, publicKey: null })
    assert.equal((await handleRequest(request({}, 'Bearer fixture-cron-secret-at-least-32-characters'))).status, 503)
  } finally {
    keys.forEach((key, i) => { if (old[i] === undefined) Deno.env.delete(key); else Deno.env.set(key, old[i]!) })
  }
})

Deno.test('rejects unsupported methods and malformed requests', async () => {
  assert.equal((await handleRequest(new Request('https://fixture.invalid'))).status, 405)
  assert.equal((await handleRequest(new Request('https://fixture.invalid', { method:'POST', body: 'invalid' }))).status, 400)
})
