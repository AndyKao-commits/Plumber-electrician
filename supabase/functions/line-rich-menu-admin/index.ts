/**
 * Mobile admin helper for creating the visitor LINE Rich Menu.
 * Authenticated boss-like users only. Uses LINE_CHANNEL_ACCESS_TOKEN from Edge secrets.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'

const VISITOR_MENU = {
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

  const image = form.get('image')
  if (!(image instanceof File)) return json({ error: '請選擇圖文選單圖片' }, 400)
  if (!['image/png', 'image/jpeg'].includes(image.type)) {
    return json({ error: '圖片必須是 PNG 或 JPEG' }, 400)
  }
  if (image.size <= 0 || image.size > 1024 * 1024) {
    return json({ error: '圖片大小需小於等於 1 MB' }, 400)
  }

  const validate = await lineRequest(
    lineToken,
    'https://api.line.me/v2/bot/richmenu/validate',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(VISITOR_MENU),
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
    body: JSON.stringify(VISITOR_MENU),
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

  await admin.from('audit_logs').insert({
    organization_id: actor.organization_id,
    actor_id: actor.id,
    actor_name: actor.name,
    action: 'line.rich_menu.create',
    target_type: 'line_rich_menu',
    target_id: richMenuId,
    result: 'ok',
    after_json: JSON.stringify({ name: VISITOR_MENU.name, default: false }),
  }).then(() => undefined, () => undefined)

  return json({
    ok: true,
    richMenuId,
    name: VISITOR_MENU.name,
    isDefault: false,
    message: '訪客圖文選單已建立並上傳圖片，尚未設為預設。',
  })
})
