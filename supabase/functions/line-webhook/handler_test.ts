import { webhookHandler, acquireEventLease, refreshPhotoCount } from './handler.ts'
function equal(a: unknown, b: unknown) { if (a !== b) throw new Error(`expected ${b}, received ${a}`) }
async function signed(body: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('test-secret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const bytes = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}
async function request(body: string, signature?: string) {
  return webhookHandler(new Request('http://localhost/webhook', { method: 'POST', headers: { 'x-line-signature': signature ?? await signed(body) }, body }))
}
Deno.test('HTTP signature and routing regression', async (t) => {
  const keys = ['LINE_CHANNEL_SECRET', 'LINE_CHANNEL_ACCESS_TOKEN', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']
  const old = keys.map(k => Deno.env.get(k))
  Deno.env.set(keys[0], 'test-secret')
  Deno.env.set(keys[1], 'test-token')
  Deno.env.delete(keys[2]); Deno.env.delete(keys[3])
  const originalFetch = globalThis.fetch
  const replies: any[] = []
  globalThis.fetch = async (input, init) => {
    equal(String(input), 'https://api.line.me/v2/bot/message/reply')
    replies.push(JSON.parse(String(init?.body)))
    return new Response('{}', { status: 200 })
  }
  try {
    await t.step('GET health', async () => equal((await webhookHandler(new Request('http://localhost'))).status, 200))
    await t.step('reject invalid signature', async () => equal((await request('{"events":[]}', 'bad')).status, 401))
    await t.step('reject signed malformed JSON', async () => equal((await request('{')).status, 400))
    await t.step('reject unsupported method', async () => equal((await webhookHandler(new Request('http://localhost', { method: 'PUT' }))).status, 405))
    for (const command of ['綁定','綁定帳號','帳號綁定','綁定教學','註冊','啟用工程管理服務','登入','網站','進入網站']) {
      await t.step('visitor command: ' + command, async () => {
        const before = replies.length
        const body = JSON.stringify({ events: [{type:'message',replyToken:'test',source:{type:'user',userId:'test'},message:{type:'text',text:command}}] })
        equal((await request(body)).status, 200)
        equal(replies.length, before+1)
        equal(replies.at(-1).messages[0].type, 'flex')
      })
    }
    await t.step('group does not return personal binding or photo prompts', async () => {
      const before = replies.length
      const body = JSON.stringify({events:['綁定','上傳照片','報價'].map(text=>({type:'message',replyToken:'test',source:{type:'group',userId:'test'},message:{type:'text',text}}))})
      equal((await request(body)).status,200); equal(replies.length,before)
    })
    await t.step('missing source type or user ID is ignored', async () => {
      const before = replies.length
      const body = JSON.stringify({events:[{type:'message',replyToken:'test',source:{userId:'test'},message:{type:'text',text:'綁定'}},{type:'message',replyToken:'test',source:{type:'user'},message:{type:'text',text:'綁定'}}]})
      equal((await request(body)).status,200); equal(replies.length,before)
    })
    await t.step('visitor location keeps customer-service reply', async () => {
      const before = replies.length
      const body = JSON.stringify({events:[{type:'message',replyToken:'test',source:{type:'user',userId:'test'},message:{type:'location',latitude:25,longitude:121}}]})
      equal((await request(body)).status,200); equal(replies.length,before+1)
      equal(replies.at(-1).messages[0].text,'已收到您的訊息，我們確認後會直接透過 LINE 回覆您。')
    })
    await t.step('welcome remains unchanged', async () => {
      await request(JSON.stringify({events:[{type:'follow',replyToken:'test',source:{type:'user',userId:'test'}}]}))
      equal(replies.at(-1).messages[0].text,'歡迎加入。\n可使用下方選單傳送報修、詢價或其他問題，我們確認後會直接透過 LINE 回覆您。')
    })
  } finally {
    globalThis.fetch=originalFetch
    keys.forEach((k,i)=>old[i]===undefined?Deno.env.delete(k):Deno.env.set(k,old[i]!))
  }
})

Deno.test('lease acquired immediately', async () => {
  let calls = 0
  equal(await acquireEventLease(async () => { calls++; return true }, 3, 0), true)
  equal(calls, 1)
})
Deno.test('lease retries briefly during concurrent request', async () => {
  let calls = 0
  equal(await acquireEventLease(async () => ++calls === 3, 4, 0), true)
  equal(calls, 3)
})
Deno.test('busy lease fails closed after bounded retries', async () => {
  let calls = 0
  equal(await acquireEventLease(async () => { calls++; return false }, 3, 0), false)
  equal(calls, 3)
})
Deno.test('lease database error is not treated as success', async () => {
  let rejected = false
  try { await acquireEventLease(async () => { throw new Error('database unavailable') }, 3, 0) } catch { rejected = true }
  equal(rejected, true)
})

Deno.test('photo summary uses scoped database count instead of stale draft count', async () => {
  const filters: string[] = []
  const query = { select: () => query, eq: (key: string, value: string) => { filters.push(key+':'+value); return query }, in: () => Promise.resolve({count:3,error:null}) }
  const draft = {organization_id:'org',profile_id:'staff',draft_payload:{batchId:'batch',photoCount:99}}
  await refreshPhotoCount({from:()=>query} as any,draft as any)
  equal(draft.draft_payload.photoCount,3)
  equal(filters.join(','),'batch_id:batch,organization_id:org,uploaded_by:staff')
})
Deno.test('photo summary without batch is zero', async () => {
  const draft = {draft_payload:{photoCount:99}}
  await refreshPhotoCount({from:()=>{throw new Error('unexpected query')}} as any,draft as any)
  equal(draft.draft_payload.photoCount,0)
})
Deno.test('photo count query failure does not fabricate a count', async () => {
  const query = { select: () => query, eq: () => query, in: () => Promise.resolve({count:null,error:{message:'unavailable'}}) }
  const draft = {draft_payload:{batchId:'batch',photoCount:9}}
  let failed = false
  try { await refreshPhotoCount({from:()=>query} as any,draft as any) } catch { failed = true }
  equal(failed,true); equal(draft.draft_payload.photoCount,9)
})
