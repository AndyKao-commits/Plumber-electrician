import { handleDisabledPush } from './index.ts'

Deno.test('legacy push endpoint returns a no-op without network or env permissions', async () => {
  const response = handleDisabledPush(new Request('https://example.invalid/line-push', { method: 'POST', body: JSON.stringify({ forceRetry: true, recipientIds: ['synthetic'] }) }))
  const data = await response.json()
  if (response.status !== 200 || data.ok !== true || data.sent !== 0 || data.failed !== 0 || data.skipped !== 0 || data.mode !== 'reply_only') throw new Error('unexpected disabled push response')
})

Deno.test('legacy push CORS preflight stays compatible', () => {
  const response = handleDisabledPush(new Request('https://example.invalid/line-push', { method: 'OPTIONS' }))
  if (response.status !== 200 || response.headers.get('Access-Control-Allow-Origin') !== '*') throw new Error('unexpected CORS response')
})
