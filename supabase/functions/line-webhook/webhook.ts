import type { LineEvent, LineMessage, LineWebhookBody, Sb } from './types.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import { handleEvent } from './routing.ts'
import {handleCanonicalLineEvent} from './canonical-routing.ts'
import {canonicalRuntimeReady,workspaceRuntime} from '../_shared/workspace-runtime.ts'
import { json, replyMessages, verifyLineSignature } from './transport.ts'
import { textMsg } from './messages.ts'

export async function webhookHandler(req: Request): Promise<Response> {
  const token = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN') ?? ''
  const secret = Deno.env.get('LINE_CHANNEL_SECRET') ?? ''
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

  if (req.method === 'GET' || req.method === 'HEAD') {
    return json({
      ok: true,
      mode: 'reply_flow_phase2',
      hasToken: token.length > 0,
      hasSecret: secret.length > 0,
      hasServiceKey: serviceKey.length > 0,
    })
  }

  if (req.method !== 'POST') {
    return new Response('method not allowed', { status: 405 })
  }

  const rawBody = await req.text()
  const signature = req.headers.get('x-line-signature') ?? ''

  if (!secret) {
    return json({ ok: false, error: 'LINE_CHANNEL_SECRET not set' }, 500)
  }
  if (!(await verifyLineSignature(rawBody, signature, secret))) {
    return json({ ok: false, error: 'invalid signature' }, 401)
  }

  let body: LineWebhookBody
  try {
    body = JSON.parse(rawBody) as LineWebhookBody
  } catch {
    return json({ ok: false, error: 'invalid json' }, 400)
  }

  if (!token) {
    return json({ ok: true, replied: 0, reason: 'no_token' })
  }

  const admin =
    supabaseUrl && serviceKey
      ? createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        })
      : null

  const mode=workspaceRuntime(Deno.env.get('WORKSPACE_IDENTITY_CONTRACT'))
  if(mode==='blocked')return json({ok:false,error:'workspace contract unavailable'},503)
  if(mode==='canonical'&&(!admin||!await canonicalRuntimeReady(()=>admin.rpc('candidate_runtime_contract'))))
    return json({ok:false,error:'workspace contract unavailable'},503)
  const dispatch=mode==='canonical'
    ? (client:Sb|null,accessToken:string,event:LineEvent)=>handleCanonicalLineEvent(client,accessToken,event,{liffIds:{
       shared:Deno.env.get('LIFF_ID')||undefined,attendance:Deno.env.get('LIFF_ID_ATTENDANCE')||undefined,
       location:Deno.env.get('LIFF_ID_LOCATION')||undefined,expense:Deno.env.get('LIFF_ID_EXPENSE')||undefined,
      }})
    : handleEvent
  let replied = 0
  for (const event of body.events ?? []) {
    if (!event.replyToken) continue
    try {
      const messages = await handleSerializedEvent(admin, token, event, dispatch)
      if (messages.length > 0 && (await replyMessages(token, event.replyToken, messages))) {
        replied += 1
      }
    } catch (err) {
      console.warn('[line-webhook] event threw', String(err).slice(0, 300))
      try {
        await replyMessages(token, event.replyToken, [
          textMsg('操作失敗，請稍後再試。未完成的草稿仍會保留。'),
        ])
        replied += 1
      } catch {
        // never crash webhook
      }
    }
  }

  return json({ ok: true, replied })
}

// The production entrypoint starts the server below; tests import the handler module directly.

export async function acquireEventLease(claim: () => Promise<boolean>, attempts = 21, delayMs = 500): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    if (await claim()) return true
    if (i + 1 < attempts) await new Promise(resolve => setTimeout(resolve, delayMs))
  }
  return false
}

export async function handleSerializedEvent(admin: Sb | null, token: string, event: LineEvent, dispatch=handleEvent): Promise<LineMessage[]> {
  const userId = String(event.source?.userId ?? '').trim()
  if (!admin || !userId || (event.source?.type && event.source.type !== 'user') || event.type === 'follow') return dispatch(admin, token, event)
  const lease = crypto.randomUUID()
  const acquired = await acquireEventLease(async () => {
    const { data, error } = await admin.rpc('claim_line_event_lease', { p_user_id: userId, p_token: lease })
    if (error) throw new Error('event lease unavailable')
    return data === true
  })
  if (!acquired) return [textMsg('上一個操作正在處理，請稍後重新操作。若是照片，請確認收到張數後再補傳。')]
  try {
    return await dispatch(admin, token, event)
  } finally {
    const { error: releaseError } = await admin.rpc('release_line_event_lease', { p_user_id: userId, p_token: lease })
    if (releaseError) console.warn('[line-webhook] event lease release failed')
  }
}
