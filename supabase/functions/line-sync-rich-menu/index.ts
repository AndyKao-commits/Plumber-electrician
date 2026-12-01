/**
 * Sync the authenticated user's LINE per-user Rich Menu based on profile role.
 * Used after website LINE Login binding and as a manual recovery action.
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
    .select('id, organization_id, name, role, access_template, line_user_id, account_status')
    .eq('id', actorAuth.id)
    .maybeSingle()

  if (profileError || !profile) return json({ error: '找不到個人資料' }, 404)
  if (profile.account_status === 'disabled') return json({ error: '此帳號已停用' }, 403)

  const lineUserId = String(profile.line_user_id ?? '').trim()
  if (!lineUserId) return json({ error: '此帳號尚未綁定 LINE' }, 400)

  const { data: settings, error: settingsError } = await admin
    .from('org_spend_settings')
    .select('line_staff_rich_menu_id, line_admin_work_rich_menu_id')
    .eq('organization_id', profile.organization_id)
    .maybeSingle()

  if (settingsError || !settings) {
    return json({ error: '找不到 LINE 圖文選單設定' }, 500)
  }

  const isAdmin =
    profile.role === 'boss' ||
    profile.role === 'owner' ||
    profile.access_template === 'owner'

  const richMenuId = String(
    isAdmin
      ? settings.line_admin_work_rich_menu_id ?? ''
      : settings.line_staff_rich_menu_id ?? '',
  ).trim()

  if (!richMenuId) {
    return json({
      error: isAdmin
        ? '管理員工作選單尚未建立'
        : '師傅／主管共用工作選單尚未建立',
    }, 400)
  }

  const response = await fetch(
    `https://api.line.me/v2/bot/user/${encodeURIComponent(lineUserId)}/richmenu/${encodeURIComponent(richMenuId)}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${lineToken}` },
    },
  )

  if (!response.ok) {
    return json(
      {
        error: 'LINE 選單同步失敗',
        detail: (await response.text()).slice(0, 300),
      },
      400,
    )
  }

  return json({
    ok: true,
    richMenuId,
    roleMenu: isAdmin ? '管理員工作頁' : '師傅／主管工作選單',
    message: isAdmin
      ? '已同步管理員工作頁'
      : '已同步師傅／主管共用工作選單',
  })
})
