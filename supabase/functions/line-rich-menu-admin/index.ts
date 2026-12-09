/**
 * Mobile admin helper for creating LINE Rich Menus.
 * Authenticated boss-like users only. Uses LINE_CHANNEL_ACCESS_TOKEN from Edge secrets.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'

type MenuKind = 'visitor' | 'staff' | 'admin_work' | 'admin_manage'

type LineAction = Record<string, unknown>
type LineMenu = {
  size: { width: number; height: number }
  selected: boolean
  name: string
  chatBarText: string
  areas: Array<{
    bounds: { x: number; y: number; width: number; height: number }
    action: LineAction
  }>
}

const APP_BASE_URL =
  (Deno.env.get('APP_BASE_URL') ?? '').trim() ||
  'https://plumber-electrician-seven.vercel.app'

function appUrl(path = '/') {
  return `${APP_BASE_URL.replace(/\/$/, '')}${path.startsWith('/') ? path : `/${path}`}`
}

function liffUri(kind: 'attendance' | 'location' | 'expense') {
  const envName =
    kind === 'attendance'
      ? 'LIFF_ID_ATTENDANCE'
      : kind === 'location'
        ? 'LIFF_ID_LOCATION'
        : 'LIFF_ID_EXPENSE'
  const dedicated = (Deno.env.get(envName) ?? '').trim()
  if (dedicated) return `https://liff.line.me/${dedicated}`
  const shared = (Deno.env.get('LIFF_ID') ?? '').trim()
  if (shared) return `https://liff.line.me/${shared}/${kind}`
  return appUrl(`/liff/${kind}`)
}

function messageAction(label: string, text: string): LineAction {
  return { type: 'message', label, text }
}

function uriAction(label: string, uri: string): LineAction {
  return { type: 'uri', label, uri }
}

function switchAction(label: string, alias: string, data: string): LineAction {
  return {
    type: 'richmenuswitch',
    label,
    richMenuAliasId: alias,
    data,
  }
}

function fullGridAreas(actions: LineAction[]) {
  const xs = [0, 833, 1667]
  const widths = [833, 834, 833]
  const ys = [0, 843]
  const height = 843
  return actions.map((action, index) => ({
    bounds: {
      x: xs[index % 3],
      y: ys[Math.floor(index / 3)],
      width: widths[index % 3],
      height,
    },
    action,
  }))
}

function adminGridAreas(actions: LineAction[], switchTo: 'admin_work' | 'admin_manage') {
  const xs = [0, 833, 1667]
  const widths = [833, 834, 833]
  const ys = [0, 750]
  const areas = actions.map((action, index) => ({
    bounds: {
      x: xs[index % 3],
      y: ys[Math.floor(index / 3)],
      width: widths[index % 3],
      height: 750,
    },
    action,
  }))
  areas.push({
    bounds: { x: 1667, y: 1500, width: 833, height: 186 },
    action:
      switchTo === 'admin_manage'
        ? switchAction('管理頁', 'admin_manage', 'richmenu=admin_manage')
        : switchAction('工作頁', 'admin_work', 'richmenu=admin_work'),
  })
  return areas
}

function menuSpec(kind: MenuKind): LineMenu {
  if (kind === 'visitor') {
    return {
      size: { width: 2500, height: 843 },
      selected: true,
      name: '訪客',
      chatBarText: '訪客服務',
      areas: [
        {
          bounds: { x: 0, y: 0, width: 833, height: 843 },
          action: {
            type: 'postback',
            label: '我要報修',
            data: 'a=visitor_prefill&t=repair',
            inputOption: 'openKeyboard',
            fillInText: '時間：\n地點：\n維修內容：',
          },
        },
        {
          bounds: { x: 833, y: 0, width: 834, height: 843 },
          action: {
            type: 'postback',
            label: '我要詢價',
            data: 'a=visitor_prefill&t=quote',
            inputOption: 'openKeyboard',
            fillInText: '施工地點：\n需求內容：\n方便聯絡時間：',
          },
        },
        {
          bounds: { x: 1667, y: 0, width: 833, height: 843 },
          action: {
            type: 'postback',
            label: '其他詢問',
            data: 'a=visitor_prefill&t=other',
            inputOption: 'openKeyboard',
            fillInText: '我想詢問：',
          },
        },
      ],
    }
  }

  const workActions = [
    messageAction('上傳照片', '上傳照片'),
    uriAction('出勤打卡', liffUri('attendance')),
    uriAction('紀錄地點', liffUri('location')),
    uriAction('記帳', liffUri('expense')),
    messageAction('待辦事項', '待辦事項'),
    uriAction('進入網站', appUrl('/')),
  ]

  if (kind === 'staff') {
    return {
      size: { width: 2500, height: 1686 },
      selected: true,
      name: '工作選單（師傅／主管）',
      chatBarText: '工作選單',
      areas: fullGridAreas(workActions),
    }
  }

  if (kind === 'admin_work') {
    return {
      size: { width: 2500, height: 1686 },
      selected: true,
      name: '管理員・工作頁',
      chatBarText: '管理員選單',
      areas: adminGridAreas(workActions, 'admin_manage'),
    }
  }

  const manageActions = [
    uriAction('申請審核', appUrl('/notifications')),
    uriAction('團隊出勤', appUrl('/team')),
    uriAction('工地管理', appUrl('/sites')),
    uriAction('工程收支', appUrl('/expenses')),
    uriAction('報價管理', appUrl('/quotes')),
    uriAction('管理後台', appUrl('/more')),
  ]
  return {
    size: { width: 2500, height: 1686 },
    selected: true,
    name: '管理員・管理頁',
    chatBarText: '管理員選單',
    areas: adminGridAreas(manageActions, 'admin_work'),
  }
}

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

async function lineRequest(token: string, url: string, init: RequestInit = {}) {
  return fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {}),
    },
  })
}

async function upsertAlias(
  token: string,
  richMenuAliasId: string,
  richMenuId: string,
): Promise<{ ok: boolean; detail?: string }> {
  const check = await lineRequest(
    token,
    `https://api.line.me/v2/bot/richmenu/alias/${richMenuAliasId}`,
  )

  const body = JSON.stringify({ richMenuId })
  if (check.ok) {
    const updated = await lineRequest(
      token,
      `https://api.line.me/v2/bot/richmenu/alias/${richMenuAliasId}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      },
    )
    return updated.ok
      ? { ok: true }
      : { ok: false, detail: (await updated.text()).slice(0, 300) }
  }

  if (check.status !== 404) {
    return { ok: false, detail: (await check.text()).slice(0, 300) }
  }

  const created = await lineRequest(token, 'https://api.line.me/v2/bot/richmenu/alias', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ richMenuAliasId, richMenuId }),
  })
  return created.ok
    ? { ok: true }
    : { ok: false, detail: (await created.text()).slice(0, 300) }
}

async function linkExistingUsers(
  admin: ReturnType<typeof createClient>,
  token: string,
  organizationId: string,
  kind: MenuKind,
  richMenuId: string,
): Promise<{ attempted: number; linked: number }> {
  if (kind !== 'staff' && kind !== 'admin_work') return { attempted: 0, linked: 0 }

  const { data } = await admin
    .from('profiles')
    .select('id, role, access_template, line_user_id, account_status')
    .eq('organization_id', organizationId)
    .not('line_user_id', 'is', null)

  const rows = Array.isArray(data) ? data : []
  const targets = rows.filter((row) => {
    if (!row.line_user_id || row.account_status === 'disabled') return false
    const isAdmin =
      row.role === 'boss' ||
      row.role === 'owner' ||
      row.access_template === 'owner'
    return kind === 'admin_work' ? isAdmin : !isAdmin
  })

  let linked = 0
  for (const row of targets) {
    const response = await lineRequest(
      token,
      `https://api.line.me/v2/bot/user/${encodeURIComponent(String(row.line_user_id))}/richmenu/${encodeURIComponent(richMenuId)}`,
      { method: 'POST' },
    )
    if (response.ok) linked += 1
  }

  return { attempted: targets.length, linked }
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

  const { data: actor, error: actorError } = await admin
    .from('profiles')
    .select('id, organization_id, name, role, access_template')
    .eq('id', actorAuth.id)
    .eq('account_status', 'active')
    .maybeSingle()
  if (actorError || !actor) return json({ error: '找不到管理者資料' }, 403)

  const allowed =
    actor.role === 'boss' ||
    actor.role === 'owner' ||
    actor.access_template === 'owner'
  if (!allowed) return json({ error: '僅管理員可建立 LINE 圖文選單' }, 403)

  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return json({ error: '請選擇圖文選單圖片' }, 400)
  }

  const kindRaw = String(form.get('kind') ?? 'visitor')
  const kind: MenuKind =
    kindRaw === 'staff' ||
    kindRaw === 'admin_work' ||
    kindRaw === 'admin_manage'
      ? kindRaw
      : 'visitor'

  const image = form.get('image')
  if (!(image instanceof File)) return json({ error: '請選擇圖文選單圖片' }, 400)
  if (!['image/png', 'image/jpeg'].includes(image.type)) {
    return json({ error: '圖片必須是 PNG 或 JPEG' }, 400)
  }
  if (image.size <= 0 || image.size > 1024 * 1024) {
    return json({ error: '圖片大小需小於等於 1 MB' }, 400)
  }

  const spec = menuSpec(kind)

  const validate = await lineRequest(
    lineToken,
    'https://api.line.me/v2/bot/richmenu/validate',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(spec),
    },
  )
  if (!validate.ok) {
    return json(
      { error: 'LINE 選單規格驗證失敗', detail: await validate.text() },
      400,
    )
  }

  const created = await lineRequest(lineToken, 'https://api.line.me/v2/bot/richmenu', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(spec),
  })
  if (!created.ok) {
    return json({ error: 'LINE 建立圖文選單失敗', detail: await created.text() }, 400)
  }

  const createdBody = (await created.json()) as { richMenuId?: string }
  const richMenuId = String(createdBody.richMenuId ?? '')
  if (!richMenuId) return json({ error: 'LINE 未回傳 richMenuId' }, 500)

  const upload = await lineRequest(
    lineToken,
    `https://api-data.line.me/v2/bot/richmenu/${richMenuId}/content`,
    {
      method: 'POST',
      headers: { 'Content-Type': image.type },
      body: await image.arrayBuffer(),
    },
  )

  if (!upload.ok) {
    const detail = await upload.text()
    await lineRequest(
      lineToken,
      `https://api.line.me/v2/bot/richmenu/${richMenuId}`,
      { method: 'DELETE' },
    ).catch(() => undefined)
    return json({ error: '圖片上傳失敗，未完成選單已清除', detail }, 400)
  }

  const column =
    kind === 'visitor'
      ? 'line_visitor_rich_menu_id'
      : kind === 'staff'
        ? 'line_staff_rich_menu_id'
        : kind === 'admin_work'
          ? 'line_admin_work_rich_menu_id'
          : 'line_admin_manage_rich_menu_id'

  const updatePayload: Record<string, unknown> = {
    organization_id: actor.organization_id,
    [column]: richMenuId,
    line_rich_menu_updated_at: new Date().toISOString(),
    updated_by: actor.id,
  }

  if (kind === 'admin_work') updatePayload.line_admin_work_alias_id = 'admin_work'
  if (kind === 'admin_manage') updatePayload.line_admin_manage_alias_id = 'admin_manage'

  const { error: settingsError } = await admin
    .from('org_spend_settings')
    .upsert(updatePayload, { onConflict: 'organization_id' })

  if (settingsError) {
    return json({
      error: 'LINE 選單已建立，但寫入系統設定失敗',
      richMenuId,
      detail: settingsError.message,
    }, 500)
  }

  let alias: string | null = null
  if (kind === 'admin_work' || kind === 'admin_manage') {
    alias = kind === 'admin_work' ? 'admin_work' : 'admin_manage'
    const aliasResult = await upsertAlias(lineToken, alias, richMenuId)
    if (!aliasResult.ok) {
      return json({
        error: 'Rich Menu 已建立，但 Alias 設定失敗',
        richMenuId,
        alias,
        detail: aliasResult.detail,
      }, 500)
    }
  }

  const userLinks = await linkExistingUsers(
    admin,
    lineToken,
    String(actor.organization_id),
    kind,
    richMenuId,
  )

  let isDefault = false
  if (kind === 'visitor') {
    const defaultResponse = await lineRequest(
      lineToken,
      `https://api.line.me/v2/bot/user/all/richmenu/${encodeURIComponent(richMenuId)}`,
      { method: 'POST' },
    )
    if (!defaultResponse.ok) {
      return json({
        error: '訪客選單已建立，但設為預設失敗',
        richMenuId,
        detail: (await defaultResponse.text()).slice(0, 300),
      }, 500)
    }
    isDefault = true
  }

  await admin.from('audit_logs').insert({
    organization_id: actor.organization_id,
    actor_id: actor.id,
    actor_name: actor.name,
    action: 'line.rich_menu.create',
    target_type: 'line_rich_menu',
    target_id: richMenuId,
    result: 'ok',
    after_json: JSON.stringify({
      kind,
      name: spec.name,
      alias,
      linked_users: userLinks,
      default: isDefault,
    }),
  }).then(() => undefined, () => undefined)

  return json({
    ok: true,
    kind,
    richMenuId,
    alias,
    linkedUsers: userLinks,
    name: spec.name,
    isDefault,
    message:
      kind === 'visitor'
        ? '訪客圖文選單已建立、上傳圖片，並已設為全體預設；已綁定內部人員仍維持各自的 per-user 選單。'
        : `${spec.name}已建立；已同步目前已綁定的對應內部人員。`,
  })
})
