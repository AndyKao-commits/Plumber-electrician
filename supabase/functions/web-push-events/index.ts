import { createClient } from 'npm:@supabase/supabase-js@2.119.0'
import webpush from 'npm:web-push@3.6.7'
import { validPushEndpoint } from '../web-push-reminders/messages.ts'

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
}
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers })
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

type Notice = { kind: 'notice' | 'todo'; title: string; detail: string; href: string | null }

function compact(value: string, max: number) {
  const normalized = value.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
  const chars = Array.from(normalized)
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : normalized
}

function safeNoticeHref(value: string | null) {
  const hasControlCharacter = Array.from(value ?? '').some((character) => character.charCodeAt(0) < 32)
  if (!value || !value.startsWith('/') || value.startsWith('//') || hasControlCharacter) return '/notifications'
  return value
}

export function noticePushContent(notice: Notice, selfCreated: boolean) {
  const noticeTitle = compact(notice.title, 80)
  const detail = compact(notice.detail, 120)
  if (notice.kind === 'todo') {
    const assigned = detail.match(/^由\s+(.+?)\s+指派$/)
    const usefulDetail = selfCreated && assigned ? '' : assigned ? `${assigned[1]}指派給你` : detail
    return {
      title: selfCreated ? '待辦已建立' : '你有新的待辦',
      body: compact([noticeTitle || '未命名待辦', usefulDetail].filter(Boolean).join('\n'), 180),
      url: safeNoticeHref(notice.href),
    }
  }
  return {
    title: noticeTitle || '工程管家通知',
    body: detail || '請開啟通知中心查看。',
    url: safeNoticeHref(notice.href),
  }
}

export async function handleRequest(req: Request) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers })
  if (req.method !== 'POST') return respond({ error: 'method_not_allowed' }, 405)
  let body: { action?: string; endpoint?: string; noticeId?: string; actorId?: string | null }
  try {
    body = await req.json()
    if (!body || typeof body !== 'object') throw Error()
  } catch {
    return respond({ error: 'invalid_request' }, 400)
  }

  const token = req.headers.get('authorization') ?? ''
  const secret = Deno.env.get('WEB_PUSH_CRON_SECRET')
  const internal = Boolean(secret && token === `Bearer ${secret}`)
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  let subscriptions: Array<{ id: string; endpoint: string; p256dh: string; auth: string }> = []
  let test = false

  if (body.action === 'test') {
    if (!token.startsWith('Bearer ') || internal) return respond({ error: 'unauthorized' }, 401)
    const { data: identity, error: authError } = await db.auth.getUser(token.slice(7))
    if (authError || !identity.user) return respond({ error: 'unauthorized' }, 401)
    const { data: profile, error: profileError } = await db.from('profiles').select('organization_id,account_status').eq('id', identity.user.id).single()
    if (profileError || profile?.account_status !== 'active') return respond({ error: 'forbidden' }, 403)
    if (typeof body.endpoint !== 'string' || !validPushEndpoint(body.endpoint)) return respond({ error: 'invalid_subscription' }, 400)
    const { data: sub, error } = await db.from('web_push_subscriptions').select('id,endpoint,p256dh,auth').eq('user_id', identity.user.id).eq('organization_id', profile.organization_id).eq('endpoint', body.endpoint).maybeSingle()
    if (error || !sub) return respond({ error: 'subscription_missing' }, 404)
    const { error: rateError } = await db.from('web_push_test_limits').insert({ user_id: identity.user.id, minute: Math.floor(Date.now() / 60000) })
    if (rateError) return respond({ error: '請稍候一分鐘再測試' }, 429)
    subscriptions = [sub]
    test = true
  } else {
    if (!internal) return respond({ error: 'unauthorized' }, 401)
    if (typeof body.noticeId !== 'string' || !uuidPattern.test(body.noticeId)) return respond({ error: 'invalid_request' }, 400)
    if (body.actorId != null && (typeof body.actorId !== 'string' || !uuidPattern.test(body.actorId))) return respond({ error: 'invalid_request' }, 400)
    const { data, error } = await db.rpc('claim_notice_phone_push', { p_notice_id: body.noticeId })
    if (error) return respond({ error: 'claim_failed' }, 500)
    subscriptions = data ?? []
  }

  if (Deno.env.get('WEB_PUSH_ENABLED') !== 'true') return respond({ error: 'notifications_disabled' }, 503)
  let accepted = 0
  let failed = 0
  for (const sub of subscriptions) {
    try {
      if (!validPushEndpoint(sub.endpoint)) throw Error()
      const { data: live, error } = await db.from('web_push_subscriptions').select('user_id,organization_id').eq('id', sub.id).maybeSingle()
      if (error || !live) throw Error()
      const { data: profile } = await db.from('profiles').select('account_status,organization_id').eq('id', live.user_id).single()
      if (profile?.account_status !== 'active' || profile.organization_id !== live.organization_id) throw Error()

      let content = { title: '工程管家測試通知', body: '收到這則通知，表示這台裝置的推播已連通。', url: '/notifications' }
      if (!test) {
        const { data: notice, error: noticeError } = await db.from('notices').select('kind,title,detail,href').eq('id', body.noticeId).eq('user_id', live.user_id).eq('organization_id', live.organization_id).eq('unread', true).maybeSingle()
        if (noticeError) throw noticeError
        if (!notice) continue
        content = noticePushContent(notice as Notice, body.actorId === live.user_id)
      }
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify({ ...content, tag: test ? 'phone-push-test' : `notice-${body.noticeId}` }),
        {
          vapidDetails: { subject: Deno.env.get('WEB_PUSH_SUBJECT')!, publicKey: Deno.env.get('WEB_PUSH_PUBLIC_KEY')!, privateKey: Deno.env.get('WEB_PUSH_PRIVATE_KEY')! },
          TTL: 300,
          timeout: 5000,
        },
      )
      accepted++
    } catch (error) {
      failed++
      if ([404, 410].includes((error as { statusCode: number }).statusCode)) await db.from('web_push_subscriptions').delete().eq('id', sub.id)
    }
  }
  return respond({ accepted, failed }, failed ? 502 : 200)
}

if (import.meta.main) Deno.serve(handleRequest)
