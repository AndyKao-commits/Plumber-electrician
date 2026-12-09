/**
 * Sync LINE unlink operations for authenticated users.
 * When disconnecting LINE from the website, remove the LINE per-user rich menu
 * first so the account immediately falls back to the Messaging API default menu.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers':
        'authorization, x-client-info, apikey, content-type',
    },
  })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return json({ ok: true })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  const lineToken = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN') ?? ''
  if (!supabaseUrl || !anonKey || !serviceKey || !lineToken) {
    return json({ error: 'server misconfigured' }, 500)
  }

  const authHeader = req.headers.get('Authorization') ?? ''
  if (!authHeader.startsWith('Bearer ')) return json({ error: '未登入' }, 401)

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  })
  const admin = createClient(supabaseUrl, serviceKey)

  const {
    data: { user: actorAuth },
    error: authError,
  } = await userClient.auth.getUser()
  if (authError || !actorAuth) return json({ error: '登入已失效' }, 401)

  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('id, line_user_id')
    .eq('id', actorAuth.id)
    .eq('account_status', 'active')
    .maybeSingle()

  if (profileError || !profile) return json({ error: '找不到個人資料' }, 404)

  const lineUserId = String(profile.line_user_id ?? '').trim()

  if (lineUserId) {
    const unlink = await fetch(
      `https://api.line.me/v2/bot/user/${encodeURIComponent(lineUserId)}/richmenu`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${lineToken}` },
      },
    )

    if (!unlink.ok && unlink.status !== 404) {
      return json(
        {
          error: 'LINE 選單解除失敗',
          detail: (await unlink.text()).slice(0, 300),
        },
        400,
      )
    }
  }

  const { data: updated, error: updateError } = await admin
    .from('profiles')
    .update({ line_user_id: null })
    .eq('id', actorAuth.id)
    .select('id, organization_id, name, role, email, phone, pay_type, line_user_id, finance_authorized, created_at')
    .single()

  if (updateError) {
    return json({ error: 'LINE 選單已解除，但系統解除綁定失敗', detail: updateError.message }, 500)
  }

  return json({
    ok: true,
    user: updated,
    message: 'LINE 已解除綁定，圖文選單已恢復為訪客預設。',
  })
})
