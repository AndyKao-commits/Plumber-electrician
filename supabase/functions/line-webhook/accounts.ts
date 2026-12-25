import type { LineMessage, Profile, Sb } from './types.ts'
import { appBaseUrl } from './navigation.ts'
import { flexMenu, textMsg } from './messages.ts'

export function isAccountCommand(text: string): boolean {
  return /^(綁定|綁定帳號|帳號綁定|綁定教學|註冊|啟用工程管理服務|登入|網站|進入網站|工程管理系統|工程系統|工程管家主頁|主頁)$/.test(text.trim())
}

export function accountCommand(text: string, bound: boolean): LineMessage[] | null {
  const t = text.trim()
  const binding = /^(綁定|綁定帳號|帳號綁定|綁定教學|註冊|啟用工程管理服務)$/.test(t)
  const website = /^(登入|網站|進入網站|工程管理系統|工程系統|工程管家主頁|主頁)$/.test(t)
  if (!binding && !website) return null
  if (website) return [flexMenu({
    altText: '工程管理網站', eyebrow: '工程管家', title: '開啟網站',
    body: '使用您的工程管理帳號登入。',
    buttons: [{ label: '開啟網站', uri: appBaseUrl(), style: 'primary' }],
  })]
  if (bound && t !== '綁定教學') return [textMsg('此 LINE 帳號已完成綁定。若要更換帳號，請先至工程管家個人中心解除綁定。')]
  return [flexMenu({
    altText: '帳號綁定教學', eyebrow: '工程管家', title: '帳號綁定',
    body: '1. 請向管理員取得工程管理帳號。\n2. 登入網站，進入個人中心。\n3. 點選「用 LINE 綁定」，取得綁定碼。\n4. 依畫面指示傳送綁定碼，完成後即可使用對應功能。',
    buttons: [{ label: '開啟網站', uri: appBaseUrl(), style: 'primary' }],
  })]
}

export function handleVisitorText(text: string): string | null {
  const t = text.trim()
  if (!t) return null

  const isRepair =
    /^時間[：:]/.test(t) &&
    /(?:^|\n)地點[：:]/.test(t) &&
    /(?:^|\n)維修內容[：:]/.test(t)
  const isQuote =
    /^施工地點[：:]/.test(t) &&
    /(?:^|\n)需求內容[：:]/.test(t) &&
    /(?:^|\n)方便聯絡時間[：:]/.test(t)
  const isOther = /^我想詢問[：:]/.test(t)

  if (isRepair || isQuote || isOther) {
    return '已收到您的訊息，我們確認後會直接透過 LINE 回覆您。'
  }

  return null
}

export function isManagerProfile(profile: Profile): boolean {
  return ['boss', 'owner', 'admin'].includes(profile.role || '') ||
    ['owner', 'admin'].includes(profile.access_template || '')
}

export async function findProfile(
  admin: Sb | null,
  lineUserId: string,
): Promise<Profile | null> {
  if (!admin || !lineUserId) return null
  const { data, error } = await admin
    .from('profiles')
    .select('id, organization_id, name, line_user_id, role, access_template')
    .eq('line_user_id', lineUserId)
    .eq('account_status', 'active')
    .maybeSingle()
  if (error) {
    throw new Error('profile lookup failed')
  }
  return data ? (data as Profile) : null
}

export async function requireProfile(
  admin: Sb | null,
  lineUserId: string,
): Promise<Profile | { error: string }> {
  if (!admin) return { error: '伺服器尚未設定資料庫。' }
  if (!lineUserId) return { error: '讀不到你的 LINE User ID。' }
  const data = await findProfile(admin, lineUserId)
  if (!data) {
    return {
      error: '尚未綁定。請先到工程管家「個人中心」按「用 LINE 綁定」。',
    }
  }
  return data as Profile
}

export function extractBindCode(text: string): string | null {
  const normalized = text
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[：:]/g, ' ')
    .trim()
  const withKeyword = normalized.match(/(?:綁定|bind)\s*([A-Za-z0-9]{6})\b/i)
  if (withKeyword?.[1]) return withKeyword[1].toUpperCase()
  const bare = normalized.match(/^([A-Za-z0-9]{6})$/i)
  if (bare?.[1]) return bare[1].toUpperCase()
  const loose = normalized.match(/(?:綁定|bind)[^A-Za-z0-9]*([A-Za-z0-9]{6})/i)
  if (loose?.[1]) return loose[1].toUpperCase()
  return null
}

export async function handleBind(
  admin: Sb | null,
  lineToken: string,
  code: string,
  lineUserId: string,
): Promise<string> {
  if (!admin) return '綁定失敗：伺服器尚未設定資料庫金鑰。'
  if (!lineUserId) return '綁定失敗：讀不到你的 LINE User ID。'

  const { data, error } = await admin.rpc('consume_line_bind_code', {
    p_code: code,
    p_line_user_id: lineUserId,
  })
  if (error) {
    console.warn('[line-webhook] consume failed', error.message)
    return `綁定失敗：系統錯誤。代碼 ${code}`
  }

  const result = (typeof data === 'string' ? JSON.parse(data) : data) as {
    ok?: boolean
    error?: string
    name?: string
  } | null

  if (!result?.ok) {
    const err = result?.error ?? 'unknown'
    if (err === 'code_not_found_or_expired') {
      return `綁定失敗：代碼 ${code} 無效或已過期。請回系統重新產生。`
    }
    return `綁定失敗（${err}）。代碼 ${code}`
  }

  const name = result.name ? `，${result.name}` : ''
  const profile = await findProfile(admin, lineUserId)
  if (!profile) {
    return `綁定成功${name}！帳號已連結；圖文選單會在設定完成後自動切換。`
  }

  const menu = await syncRichMenuForProfile(admin, lineToken, profile, lineUserId)
  if (menu.linked) {
    return `綁定成功${name}！已切換為${menu.label}圖文選單。`
  }

  console.warn('[line-webhook] rich menu not linked after bind', menu.reason)
  return `綁定成功${name}！帳號已連結；圖文選單尚未完成設定，稍後會自動套用。`
}

type OrgRichMenuConfig = { line_staff_rich_menu_id: string | null }

async function getOrgRichMenuConfig(
  admin: Sb,
  organizationId: string,
): Promise<OrgRichMenuConfig | null> {
  const { data, error } = await admin
    .from('org_spend_settings')
    .select(
      'line_staff_rich_menu_id',
    )
    .eq('organization_id', organizationId)
    .maybeSingle()

  if (error) {
    console.warn('[line-webhook] rich menu config lookup failed', error.message)
    return null
  }
  return (data as OrgRichMenuConfig | null) ?? null
}

async function linkRichMenuToUser(
  lineToken: string,
  lineUserId: string,
  richMenuId: string,
): Promise<{ ok: boolean; detail?: string }> {
  const response = await fetch(
    `https://api.line.me/v2/bot/user/${encodeURIComponent(lineUserId)}/richmenu/${encodeURIComponent(richMenuId)}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${lineToken}` },
    },
  )
  if (response.ok) return { ok: true }
  return {
    ok: false,
    detail: (await response.text()).slice(0, 300),
  }
}

export async function syncRichMenuForProfile(
  admin: Sb,
  lineToken: string,
  profile: Profile,
  lineUserId: string,
): Promise<{ linked: boolean; label: string; reason?: string }> {
  const config = await getOrgRichMenuConfig(admin, profile.organization_id)
  const richMenuId = config?.line_staff_rich_menu_id
  const label = '工作'

  if (!richMenuId) return { linked: false, label, reason: 'shared work rich menu not configured' }

  const linked = await linkRichMenuToUser(lineToken, lineUserId, richMenuId)
  return {
    linked: linked.ok,
    label,
    reason: linked.ok ? undefined : linked.detail || 'LINE API link failed',
  }
}
