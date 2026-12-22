import { webhookHandler as handleWebhook } from './handler.ts'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}
const secret = 'ci-only-line-secret'
async function signedRequest(events: unknown[], valid = true) {
  const body = JSON.stringify({ events })
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))
  return new Request('https://webhook.invalid', { method: 'POST', headers: { 'x-line-signature': valid ? btoa(String.fromCharCode(...new Uint8Array(mac))) : 'invalid' }, body })
}

Deno.test('signed webhook rejects non-private events before any database or LINE call', async () => {
  const env = { LINE_CHANNEL_SECRET: secret, LINE_CHANNEL_ACCESS_TOKEN: 'ci-token', SUPABASE_URL: 'https://database.invalid', SUPABASE_SERVICE_ROLE_KEY: 'ci-key' }
  const previous = Object.fromEntries(Object.keys(env).map(k => [k, Deno.env.get(k)]))
  const originalFetch = globalThis.fetch
  const calls: { url: string; body: string }[] = []
  try {
    for (const [k,v] of Object.entries(env)) Deno.env.set(k,v)
    globalThis.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      calls.push({ url, body: String(init?.body ?? '') })
      if (url === 'https://api.line.me/v2/bot/message/reply') return new Response('{}', { status: 200 })
      throw new Error('Unexpected external request: ' + url)
    }
    const actions = [
      { type: 'message', message: { type: 'text', text: '報價管理' } },
      { type: 'postback', postback: { data: 'a=cash_confirm' } },
      { type: 'postback', postback: { data: 'a=att_in' } },
      { type: 'message', message: { type: 'image', id: 'ci-photo' } },
      { type: 'message', message: { type: 'location', latitude: 25, longitude: 121 } },
      { type: 'follow' },
    ]
    for (const source of [{ type: 'group', userId: 'U-ci' }, { type: 'room', userId: 'U-ci' }, { type: 'user' }, { type: 'user', userId: ' ' }, undefined]) {
      for (const action of actions) {
        const response = await handleWebhook(await signedRequest([{ ...action, source, replyToken: 'ci-reply' }]))
        assert(response.status === 200, 'ignored event HTTP status')
        assert((await response.json()).replied === 0, 'ignored event replied')
        assert(calls.length === 0, 'ignored event made an external call')
      }
    }
    const follow = { type: 'follow', source: { type: 'user', userId: 'U-ci' }, replyToken: 'ci-reply' }
    const bad = await handleWebhook(await signedRequest([follow], false))
    assert(bad.status === 401 && calls.length === 0, 'invalid signature accepted')
    const good = await handleWebhook(await signedRequest([follow]))
    assert(good.status === 200 && (await good.json()).replied === 1, 'private follow failed')
    assert(Number(calls.length) === 1, 'unexpected number of reply requests')
    assert(JSON.parse(calls[0].body).messages[0].text === '歡迎加入。\n可使用下方選單傳送報修、詢價或其他問題，我們確認後會直接透過 LINE 回覆您。', 'welcome text changed')
  } finally {
    globalThis.fetch = originalFetch
    for (const [k,v] of Object.entries(previous)) v === undefined ? Deno.env.delete(k) : Deno.env.set(k,v)
  }
})

Deno.test('canonical signed webhook requires DB contract and never falls back',async()=>{
 const env={LINE_CHANNEL_SECRET:secret,LINE_CHANNEL_ACCESS_TOKEN:'ci-token',SUPABASE_URL:'https://database.invalid',SUPABASE_SERVICE_ROLE_KEY:'ci-key',WORKSPACE_IDENTITY_CONTRACT:'canonical-v1'}
 const previous=Object.fromEntries(Object.keys(env).map(k=>[k,Deno.env.get(k)]))
 const originalFetch=globalThis.fetch
 let marker:unknown='legacy',calls:string[]=[],reply=''
 try{
  for(const [k,v] of Object.entries(env))Deno.env.set(k,v)
  globalThis.fetch=async(input,init)=>{
   const url=input instanceof Request?input.url:String(input)
   calls.push(url)
   if(url.endsWith('/rpc/candidate_runtime_contract'))return new Response(JSON.stringify(marker),{headers:{'Content-Type':'application/json'}})
   if(url==='https://api.line.me/v2/bot/message/reply'){reply=String(init?.body??'');return new Response('{}')}
   throw Error('Unexpected request')
  }
  const follow={type:'follow',source:{type:'user',userId:'U-ci'},replyToken:'ci-reply'}
  assert((await handleWebhook(await signedRequest([follow],false))).status===401&&calls.length===0,'invalid signature accessed DB')
  assert((await handleWebhook(await signedRequest([follow]))).status===503&&calls.length===1,'wrong contract dispatched')
  marker='canonical-v1'
  assert((await handleWebhook(await signedRequest([follow]))).status===200&&calls.length===3,'ready contract not dispatched')
  assert(reply.includes('請先於網站完成帳號綁定'),'legacy reply selected')
  Deno.env.set('WORKSPACE_IDENTITY_CONTRACT','typo')
  assert((await handleWebhook(await signedRequest([follow]))).status===503&&calls.length===3,'unknown contract dispatched')
 }finally{
  globalThis.fetch=originalFetch
  for(const [k,v] of Object.entries(previous))v===undefined?Deno.env.delete(k):Deno.env.set(k,v)
 }
})
