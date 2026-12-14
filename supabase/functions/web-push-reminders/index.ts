import { createClient } from 'npm:@supabase/supabase-js@2.119.0'
import webpush from 'npm:web-push@3.6.7'
import { reminderPayload, reminderWindow, validPushEndpoint, type ReminderSlot } from './messages.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
})

export async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  const enabled = Deno.env.get('WEB_PUSH_ENABLED') === 'true'
  const publicKey = Deno.env.get('WEB_PUSH_PUBLIC_KEY')
  const privateKey = Deno.env.get('WEB_PUSH_PRIVATE_KEY')
  const subject = Deno.env.get('WEB_PUSH_SUBJECT')
  const cronSecret = Deno.env.get('WEB_PUSH_CRON_SECRET')
  const ready = Boolean(enabled && publicKey && privateKey && subject && cronSecret && cronSecret.length >= 32)
  const cronRequest = Boolean(cronSecret && req.headers.get('authorization') === `Bearer ${cronSecret}`)
  // Configuration is public (the VAPID public key is deliberately public). It cannot send anything.
  if (!cronRequest) {
    let body: unknown
    try { body = await req.json() } catch { return json({ error: 'invalid_request' }, 400) }
    if (body && typeof body === 'object' && 'action' in body && body.action === 'config') return json({ enabled: ready, publicKey: ready ? publicKey : null })
    return json({ error: 'unauthorized' }, 401)
  }
  if (!ready) return json({ error: 'notifications_disabled' }, 503)
  const window = reminderWindow(new Date())
  if (!window) return json({ sent: 0, reason: 'outside_schedule' })
  const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const started = Date.now()
  let accepted = 0
  let failed = 0
  try {
    // Bounded batches; database reservation prevents duplicate deliveries from concurrent invocations.
    while (Date.now() - started < 40_000) {
      const current = reminderWindow(new Date())
      if (!current || current.slot !== window.slot || current.date !== window.date) break
      const { data, error } = await client.rpc('claim_web_push_reminders')
      if (error) throw new Error('claim_failed')
      if (!data?.length) break
      const rows = data as Array<{
        delivery_id: string; subscription_id: string; endpoint: string; p256dh: string; auth: string;
        slot: ReminderSlot; local_date: string; message_index: number;
      }>
      // Ten at a time, with an explicit network timeout and no automatic retry.
      for (let i = 0; i < rows.length; i += 10) {
        await Promise.all(rows.slice(i, i + 10).map(async row => {
          let status = 'failed'
          try {
            if (!validPushEndpoint(row.endpoint)) throw new Error('invalid_endpoint')
            // Recheck revocation and active membership immediately before sending.
            const { data: live, error: liveError } = await client.from('web_push_subscriptions')
              .select('id, organization_id, profiles!inner(account_status, organization_id)')
              .eq('id', row.subscription_id).maybeSingle()
            const profile = live?.profiles as unknown as { account_status: string; organization_id: string } | undefined
            if (liveError) throw new Error('subscription_check_failed')
            const sendWindow = reminderWindow(new Date())
            if (!sendWindow || sendWindow.slot !== row.slot || sendWindow.date !== row.local_date ||
              !live || profile?.account_status !== 'active' || profile.organization_id !== live.organization_id) {
              status = 'expired'
            } else {
              await webpush.sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
                JSON.stringify(reminderPayload(row.slot, row.message_index, row.local_date)), {
                  vapidDetails: { subject: subject!, publicKey: publicKey!, privateKey: privateKey! },
                  TTL: 300, urgency: 'normal', timeout: 5000,
                })
              status = 'accepted'
              accepted++
            }
          } catch (error) {
            failed++
            const code = (error as { statusCode?: number }).statusCode
            if (code === 404 || code === 410) {
              status = 'expired'
              const { error: deleteError } = await client.from('web_push_subscriptions').delete().eq('id', row.subscription_id)
              if (deleteError) throw new Error('expired_subscription_cleanup_failed')
            }
          }
          const { error: resultError } = await client.from('web_push_deliveries').update({ status }).eq('id', row.delivery_id)
          if (resultError) throw new Error('delivery_status_failed')
        }))
      }
      if (rows.length < 100) break
    }
    return json({ accepted, failed })
  } catch {
    // Do not log endpoints, encryption keys, authorization headers, or provider response bodies.
    return json({ error: 'dispatch_incomplete', accepted, failed }, 500)
  }
}

if (import.meta.main) Deno.serve(handleRequest)
