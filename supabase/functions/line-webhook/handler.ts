/**
 * LINE webhook — reply-only (DEC-007).
 * Phase 1: flow drafts + batch photo upload + todos Flex.
 * Phase 2: attendance clock/switch-site.
 * V1.0: 記帳 → expense_reports / cash_receipt_reports；紀錄地點＝足跡.
 * No proactive push / broadcast / timeout reminders.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import { understandWorkText, type ManagedSemanticRule, type SemanticAction } from './nlpEngine.ts'

type Sb = ReturnType<typeof createClient>

type LineEvent = {
  type?: string
  replyToken?: string
  source?: { type?: string; userId?: string }
  message?: {
    type?: string
    text?: string
    id?: string
    title?: string
    address?: string
    latitude?: number
    longitude?: number
  }
  postback?: { data?: string }
}

type LineWebhookBody = { events?: LineEvent[] }

type Profile = {
  id: string
  organization_id: string
  name: string | null
  line_user_id: string | null
  role: string | null
  access_template: string | null
}

type FlowType = 'photo_upload' | 'todos' | 'attendance' | 'purchase' | 'location'
type FlowStatus =
  | 'idle'
  | 'collecting'
  | 'awaiting_confirmation'
  | 'processing'
  | 'completed'
  | 'cancelled'
  | 'paused'
  | 'expired'

function isFlowIntent(v: string | null | undefined): v is FlowType {
  return (
    v === 'photo_upload' ||
    v === 'todos' ||
    v === 'attendance' ||
    v === 'purchase' ||
    v === 'location'
  )
}

function flowTypeFromPostbackAction(action: string): FlowType | null {
  if (
    action === 'att_in' ||
    action === 'att_out' ||
    action === 'att_site' ||
    action === 'att_site_pick'
  ) {
    return 'attendance'
  }
  if (
    action === 'photo_start' ||
    action === 'photo_page' ||
    action === 'photo_site' ||
    action === 'photo_type' ||
    action === 'photo_done' ||
    action === 'photo_cancel'
  ) {
    return 'photo_upload'
  }
  if (
    action === 'cash_kind' ||
    action === 'cash_site' ||
    action === 'cash_misc' ||
    action === 'cash_loc_skip' ||
    action === 'cash_receipt_skip' ||
    action === 'cash_confirm'
  ) {
    return 'purchase'
  }
  if (
    action === 'loc_share' ||
    action === 'loc_site' ||
    action === 'loc_site_pick'
  ) {
    return 'location'
  }
  if (action === 'todo_done' || action === 'todo_view') return 'todos'
  return null
}

type DraftRow = {
  id: string
  organization_id: string
  profile_id: string
  line_user_id: string
  flow_type: FlowType
  flow_status: FlowStatus
  current_step: string | null
  draft_payload: Record<string, unknown>
  last_activity_at: string
  paused_at: string | null
  expires_at: string | null
}

type LineMessage = Record<string, unknown>

const PAUSE_AFTER_MS = 30 * 60 * 1000
const EXPIRE_AFTER_MS = 24 * 60 * 60 * 1000

// Keep LINE Flex cards in step with the website's shared light design tokens.
const LINE_BRAND = {
  background: '#EEF3F4',
  surface: '#FFFFFF',
  accent: '#1F7A74',
  primaryAction: '#1B3A4B',
  text: '#17303D',
  mutedText: '#4A6572',
} as const

function lineTheme(_profile?: Profile) {
  return LINE_BRAND
}

const FLOW_LABELS: Record<FlowType, string> = {
  photo_upload: '上傳照片',
  todos: '待辦事項',
  attendance: '出勤打卡',
  purchase: '記帳',
  location: '紀錄地點',
}

const PHOTO_TYPE_LABELS: Record<string, string> = {
  before: '施工前',
  during: '施工中',
  after: '施工後',
  acceptance: '驗收',
  unclassified: '尚未分類',
}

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

  let replied = 0
  for (const event of body.events ?? []) {
    if (!event.replyToken) continue
    try {
      const messages = await handleSerializedEvent(admin, token, event)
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

async function handleSerializedEvent(admin: Sb | null, token: string, event: LineEvent): Promise<LineMessage[]> {
  const userId = String(event.source?.userId ?? '').trim()
  if (!admin || !userId || (event.source?.type && event.source.type !== 'user') || event.type === 'follow') return handleEvent(admin, token, event)
  const lease = crypto.randomUUID()
  const acquired = await acquireEventLease(async () => {
    const { data, error } = await admin.rpc('claim_line_event_lease', { p_user_id: userId, p_token: lease })
    if (error) throw new Error('event lease unavailable')
    return data === true
  })
  if (!acquired) return [textMsg('上一個操作正在處理，請稍後重新操作。若是照片，請確認收到張數後再補傳。')]
  try {
    return await handleEvent(admin, token, event)
  } finally {
    const { error: releaseError } = await admin.rpc('release_line_event_lease', { p_user_id: userId, p_token: lease })
    if (releaseError) console.warn('[line-webhook] event lease release failed')
  }
}

async function handleEvent(
  admin: Sb | null,
  lineToken: string,
  event: LineEvent,
): Promise<LineMessage[]> {
  const lineUserId = String(event.source?.userId ?? '').trim()
  // Personal drafts and sensitive results must never be exposed in group chats.
  if (event.source?.type !== 'user' || !lineUserId) return []

  if (event.type === 'follow') {
    return [
      textMsg(
        '歡迎加入。\n可使用下方選單傳送報修、詢價或其他問題，我們確認後會直接透過 LINE 回覆您。',
      ),
    ]
  }

  if (event.type === 'postback') {
    const postbackData = String(event.postback?.data ?? '')
    if (isVisitorPrefillPostback(postbackData)) return []
    if (isRichMenuSwitchPostback(postbackData)) {
      const profile = await findProfile(admin, lineUserId)
      if (admin && profile) await syncRichMenuForProfile(admin, lineToken, profile, lineUserId)
      return []
    }
    return handlePostback(admin, lineToken, lineUserId, postbackData)
  }

  if (event.type !== 'message') return []

  const msgType = String(event.message?.type ?? '')
  const text = String(event.message?.text ?? '').trim()

  if (msgType === 'image') {
    return handleImageEvent(admin, lineToken, lineUserId, String(event.message?.id ?? ''), !event.source?.type || event.source.type === 'user')
  }

  if (msgType === 'location') {
    const profile = await findProfile(admin, lineUserId)
    if (!profile) return [textMsg('已收到您的訊息，我們確認後會直接透過 LINE 回覆您。')]
    return handleLocationMessage(admin, lineUserId, {
      title: String(event.message?.title ?? '').trim(),
      address: String(event.message?.address ?? '').trim(),
      latitude: Number(event.message?.latitude),
      longitude: Number(event.message?.longitude),
    })
  }

  if (msgType !== 'text') return []

  const privateChat = !event.source?.type || event.source.type === 'user'
  const bindCode = extractBindCode(text)
  if (!privateChat && (bindCode || isAccountCommand(text))) return []
  if (bindCode) {
    return [textMsg(await handleBind(admin, lineToken, bindCode, lineUserId))]
  }

  const profileLookup = await findProfile(admin, lineUserId)
  const accountReply = privateChat ? accountCommand(text, Boolean(profileLookup)) : null
  if (accountReply) return accountReply
  const visitorReply = privateChat ? handleVisitorText(text) : null
  if (visitorReply) return [textMsg(visitorReply)]
  if (!profileLookup) {
    return []
  }

  return handleTextCommand(admin, lineUserId, text, privateChat)
}

function isVisitorPrefillPostback(data: string): boolean {
  const params = parsePostbackData(data)
  return params.a === 'visitor_prefill'
}

function isRichMenuSwitchPostback(data: string): boolean {
  const params = parsePostbackData(data)
  return params.richmenu === 'admin_work' || params.richmenu === 'admin_manage'
}

function isAccountCommand(text: string): boolean {
  return /^(綁定|綁定帳號|帳號綁定|綁定教學|註冊|啟用工程管理服務|登入|網站|進入網站|工程管理系統|工程系統|工程管家主頁|主頁)$/.test(text.trim())
}

function accountCommand(text: string, bound: boolean): LineMessage[] | null {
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

function handleVisitorText(text: string): string | null {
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

async function handleTextCommand(
  admin: Sb | null,
  lineUserId: string,
  text: string,
  privateChat: boolean,
): Promise<LineMessage[]> {
  const intent = parseMenuIntent(text)
  if (intent === 'open_app') {
    return [
      flexMenu({
        altText: '開啟工程管家',
        eyebrow: '開啟網站',
        title: '工程管家',
        body: '查看出勤、收支與工地。',
        buttons: [{ label: '開啟', uri: appBaseUrl(), style: 'primary' }],
      }),
    ]
  }
  const profile = await requireProfile(admin, lineUserId)
  if ('error' in profile) {
    if (intent) return [textMsg(profile.error)]
    return []
  }

  const gate = await prepareActiveDraft(admin, profile)

  // Expired: clear notice, then allow starting a new intent in the same turn
  if (gate.age === 'expired') {
    const notice = gate.messages ?? [
      textMsg('原本未完成的操作已超過保留時間，草稿已清除。'),
    ]
    if (isFlowIntent(intent)) {
      return [...notice, ...(await startFlow(admin, profile, intent))]
    }
    return notice
  }

  // Paused: same feature → resume prompt path; other feature → switch guard
  if (gate.age === 'paused' && gate.draft) {
    if (intent === 'cancel') {
      return cancelDraftWithCleanup(admin, gate.draft)
    }
    if (intent === 'resume' || intent === gate.draft.flow_type) {
      return resumeDraft(admin, profile, gate.draft)
    }
    if (isFlowIntent(intent)) {
      return switchGuardMessages(gate.draft, intent)
    }
    return gate.messages ?? []
  }

  if (intent === 'cancel') {
    if (!gate.draft) {
      return [
        flexMenu({
          altText: '沒有進行中的操作',
          eyebrow: '操作取消',
          title: '沒有進行中的操作',
          body: '可從圖文選單開始功能',
        }),
      ]
    }
    return cancelDraftWithCleanup(admin, gate.draft)
  }

  if (intent === 'resume') {
    if (!gate.draft) return [textMsg('目前沒有可繼續的操作。')]
    return resumeDraft(admin, profile, gate.draft)
  }

  // A free sentence is interpreted only when no existing LINE draft needs its text.
  // The parser never writes business data; every write opens an authenticated form.
  if (privateChat && !gate.draft && !['上傳照片', '出勤打卡', '紀錄地點', '記帳', '待辦事項'].includes(text)) {
    const semantic = await handleSemanticText(admin, profile, text)
    if (semantic) return semantic
  }

  if (isFlowIntent(intent)) {
    if (gate.draft && gate.draft.flow_type !== intent) {
      return switchGuardMessages(gate.draft, intent)
    }
    if (gate.draft && gate.draft.flow_type === intent) {
      return resumeDraft(admin, profile, gate.draft)
    }
    return startFlow(admin, profile, intent)
  }

  // In-flow free text
  if (gate.draft?.flow_type === 'photo_upload') {
    return handlePhotoText(admin, profile, gate.draft, text)
  }
  if (gate.draft?.flow_type === 'attendance') {
    return handleAttendanceText(admin, profile, gate.draft, text)
  }
  if (gate.draft?.flow_type === 'purchase') {
    return handlePurchaseText(admin, profile, gate.draft, text)
  }
  if (gate.draft?.flow_type === 'location') {
    return handleLocationText(admin, profile, gate.draft, text)
  }

  // Silent for unrelated chatter (rich menu handles entry)
  return []
}


function isManagerProfile(profile: Profile): boolean {
  return ['boss', 'owner', 'admin'].includes(profile.role || '') ||
    ['owner', 'admin'].includes(profile.access_template || '')
}

function liffSharedUri(path: 'todos'): string {
  const shared = (Deno.env.get('LIFF_ID') ?? '').trim()
  return shared ? `https://liff.line.me/${shared}/${path}` : `${appBaseUrl()}/liff/${path}`
}

function withSafePrefill(uri: string, params: Record<string, string | number | undefined>): string {
  const url = new URL(uri)
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && String(value).length <= 200) url.searchParams.set(key, String(value))
  }
  return url.toString()
}

async function enabledSemanticRules(admin: Sb, profile: Profile): Promise<ManagedSemanticRule[]> {
  const { data, error } = await admin.from('nlp_rules')
    .select('kind,intent_id,payload,priority,enabled')
    .eq('organization_id', profile.organization_id).eq('enabled', true).limit(100)
  if (error) throw new Error('semantic rules unavailable')
  return (data ?? []).filter(row => typeof row.payload?.term === 'string').map(row => ({
    kind: row.kind, intentId: row.intent_id, term: row.payload.term,
    priority: row.priority, enabled: row.enabled,
  }))
}

export async function handleSemanticText(admin: Sb, profile: Profile, text: string): Promise<LineMessage[] | null> {
  if (text.length > 500) return [textMsg('語句太長，請分成幾句再試。')]
  let rules: ManagedSemanticRule[]
  try { rules = await enabledSemanticRules(admin, profile) }
  catch { return [textMsg('語意規則暫時無法載入，請使用下方圖文選單。')] }
  const result = understandWorkText(text, new Date(), rules)
  if (!result.actions.length) {
    if (/(?:上傳|傳送|傳|拍).{0,6}照片/.test(text) && !/(?:不要|不用|取消|別|嗎|[?？])/.test(text)) {
      return promptNativePhotoUpload()
    }
    if (/^(?:紀錄|記錄)(?:施工)?地點$/.test(text)) return handoffLocationToLiff()
    return null
  }
  if (result.actions.length > 4 || result.actions.some(action => action.ambiguities.length)) {
    return [textMsg('這句話有多項或不明確的操作，請分開說或補充後再試。')]
  }
  const messages: LineMessage[] = []
  for (const action of result.actions) {
    const next = await semanticActionMessage(admin, profile, action)
    messages.push(...next)
  }
  return messages.slice(0, 5)
}

async function semanticActionMessage(admin: Sb, profile: Profile, action: SemanticAction): Promise<LineMessage[]> {
  const label: Record<SemanticAction['intent'], string> = {
    'attendance.clock_in': '上班打卡', 'attendance.clock_out': '下班打卡',
    'expense.create': '新增支出', 'expense.advance': '登記員工代墊',
    'receipt.create': '登記收款', 'todo.create': '新增待辦',
    'todo.query': '查詢待辦', 'site.query': '查詢工程案件', 'quote.query': '查詢報價',
    'photo.upload': '上傳施工照片', 'location.record': '紀錄施工地點',
  }
  if (action.intent === 'todo.query') return buildTodosMessages(admin, profile)
  if (action.intent === 'site.query') {
    const sites = await listSitesForProfile(admin, profile)
    const hint = action.slots.siteHint
    const matched = hint ? sites.filter(site => site.name.includes(hint)) : sites
    if (!matched.length) return [textMsg('目前沒有符合權限的進行中案件。')]
    return [textMsg(`可查詢的工程案件：\n${matched.slice(0, 10).map(site => '・' + site.name).join('\n')}\n詳細資料請在工程管家查看。`)]
  }
  if (action.intent === 'quote.query') return buildQuotesLineMessages(admin, profile)
  if (action.intent === 'photo.upload') return promptNativePhotoUpload()
  const uri = action.intent.startsWith('attendance.') ? attendanceLiffUri()
    : action.intent === 'location.record' ? locationLiffUri()
    : action.intent === 'todo.create' ? withSafePrefill(liffSharedUri('todos'), { task: action.slots.task })
    : withSafePrefill(expenseLiffUri(), {
        kind: action.intent === 'receipt.create' ? 'receipt' : 'expense',
        advance: action.intent === 'expense.advance' ? '1' : undefined,
        amount: action.slots.amount,
        item: action.slots.item,
      })
  return [flexMenu({
    altText: label[action.intent], eyebrow: '語意操作', title: label[action.intent],
    body: action.intent === 'todo.create' && action.slots.task
      ? `辨識待辦：${action.slots.task}\n請在表單檢查後送出。`
      : action.slots.amount
        ? `辨識金額：NT$${action.slots.amount.toLocaleString()}\n請在表單檢查案件、分類與金額後送出。`
        : '已辨識操作；請在表單檢查內容並確認。文字訊息不會直接寫入資料。',
    buttons: [{ label: '開啟表單', uri, style: 'primary' }],
  })]
}

async function handlePostback(
  admin: Sb | null,
  lineToken: string,
  lineUserId: string,
  data: string,
): Promise<LineMessage[]> {
  const params = parsePostbackData(data)
  const action = params.a || ''
  const profile = await requireProfile(admin, lineUserId)
  if ('error' in profile) return [textMsg(profile.error)]

  const gate = await prepareActiveDraft(admin, profile)
  if (
    gate.messages &&
    (gate.age === 'expired' || gate.age === 'paused') &&
    action !== 'resume' &&
    action !== 'cancel' &&
    action !== 'switch' &&
    action !== 'photo_cancel'
  ) {
    return gate.messages
  }

  if (action === 'cancel') {
    if (!gate.draft) {
      return [
        flexMenu({
          altText: '沒有進行中的操作',
          eyebrow: '操作取消',
          title: '沒有進行中的操作',
          body: '可從圖文選單開始功能',
        }),
      ]
    }
    return cancelDraftWithCleanup(admin, gate.draft)
  }

  if (action === 'resume') {
    if (!gate.draft) return [textMsg('目前沒有可繼續的操作。')]
    if (gate.draft.flow_status === 'paused') {
      await touchDraft(admin, gate.draft.id, {
        flow_status: 'collecting',
        paused_at: null,
        expires_at: null,
      })
      gate.draft.flow_status = 'collecting'
    }
    return resumeDraft(admin, profile, gate.draft)
  }

  if (action === 'switch') {
    const to = params.to as FlowType
    if (!isFlowIntent(to)) {
      return [textMsg('無法辨識要切換的功能。')]
    }
    if (gate.draft) {
      const cleanup = await cleanupDraftMedia(admin, gate.draft)
      if (!cleanup.ok) {
        return [
          flexMenu({
            altText: '切換前請先清除',
            eyebrow: '切換功能',
            title: '尚有資料未清除',
            body: cleanup.message || '請先成功取消目前操作再切換',
            buttons: [
              { label: '再試取消', data: 'a=cancel', style: 'primary' },
              { label: '繼續目前操作', data: 'a=resume', style: 'secondary' },
            ],
          }),
        ]
      }
      await finalizeDraft(admin, gate.draft.id, 'cancelled')
    }
    return startFlow(admin, profile, to)
  }

  // Consistent unfinished-flow guard for feature postbacks
  const targetFlow = flowTypeFromPostbackAction(action)
  if (
    targetFlow &&
    gate.draft &&
    gate.draft.flow_type !== targetFlow &&
    action !== 'todo_done' &&
    action !== 'todo_view'
  ) {
    return switchGuardMessages(gate.draft, targetFlow)
  }
  // Todos are one-shot; if another draft is open, ask before interrupting
  if (
    (action === 'todo_done' || action === 'todo_view') &&
    gate.draft &&
    gate.draft.flow_type !== 'todos'
  ) {
    return switchGuardMessages(gate.draft, 'todos')
  }

  if (action === 'att_in') {
    const draft =
      gate.draft?.flow_type === 'attendance'
        ? gate.draft
        : await createDraft(admin, profile, 'attendance', 'menu', {})
    return clockInLine(admin, profile, draft)
  }

  if (action === 'att_out') {
    const draft =
      gate.draft?.flow_type === 'attendance'
        ? gate.draft
        : await createDraft(admin, profile, 'attendance', 'menu', {})
    return clockOutLine(admin, profile, draft)
  }

  if (action === 'att_site') {
    const draft =
      gate.draft?.flow_type === 'attendance'
        ? gate.draft
        : await createDraft(admin, profile, 'attendance', 'select_site', {})
    return promptAttendanceSite(admin, profile, draft)
  }

  if (action === 'att_site_pick') {
    // Site pick works even without an open attendance draft (after clock-in carousel).
    const draft =
      gate.draft?.flow_type === 'attendance' ? gate.draft : null
    return assignAttendanceSite(admin, profile, draft, params.id || '')
  }

  if (action === 'loc_share') {
    const draft =
      gate.draft?.flow_type === 'location'
        ? gate.draft
        : await createDraft(admin, profile, 'location', 'await_location', {})
    return handoffLocationToWeb(admin, draft)
  }

  if (action === 'loc_site') {
    const draft =
      gate.draft?.flow_type === 'location'
        ? gate.draft
        : await createDraft(admin, profile, 'location', 'select_site', {})
    return promptLocationSites(admin, profile, draft)
  }

  if (action === 'loc_site_pick') {
    if (!gate.draft || gate.draft.flow_type !== 'location') {
      return [textMsg('請先點「紀錄地點」。')]
    }
    return saveLocationBySite(admin, profile, gate.draft, params.id || '')
  }

  if (action === 'photo_cancel') {
    if (!gate.draft || gate.draft.flow_type !== 'photo_upload') {
      return [textMsg('目前沒有進行中的上傳照片流程。')]
    }
    return cancelDraftWithCleanup(admin, gate.draft)
  }

  if (action === 'cash_kind') {
    if (!gate.draft || gate.draft.flow_type !== 'purchase') {
      return [textMsg('請先點「記帳」。')]
    }
    return selectCashKind(admin, profile, gate.draft, params.k || '')
  }

  if (action === 'cash_site') {
    if (!gate.draft || gate.draft.flow_type !== 'purchase') {
      return [textMsg('請先點「記帳」。')]
    }
    return selectCashSite(admin, profile, gate.draft, params.id || '')
  }

  if (action === 'cash_misc') {
    if (!gate.draft || gate.draft.flow_type !== 'purchase') {
      return [textMsg('請先點「記帳」。')]
    }
    return selectCashMisc(admin, profile, gate.draft)
  }

  if (action === 'cash_loc_skip') {
    if (!gate.draft || gate.draft.flow_type !== 'purchase') {
      return [textMsg('請先點「記帳」。')]
    }
    return skipCashLocation(admin, profile, gate.draft)
  }

  if (action === 'cash_receipt_skip') {
    if (!gate.draft || gate.draft.flow_type !== 'purchase') {
      return [textMsg('請先點「記帳」。')]
    }
    return promptCashConfirm(admin, gate.draft)
  }

  if (action === 'cash_confirm') {
    if (!gate.draft || gate.draft.flow_type !== 'purchase') {
      return [textMsg('請先點「記帳」。')]
    }
    if (params.id !== gate.draft.id) return [textMsg('確認按鈕已失效，請重新開啟目前草稿確認。')]
    return submitFieldCash(admin, profile, gate.draft)
  }

  // Legacy postback aliases from older rich menus
  if (action === 'pur_mode' || action === 'pur_site' || action === 'pur_site_skip' || action === 'pur_confirm') {
    return [textMsg('採購申請已改為「記帳」。請從圖文選單重新開始。')]
  }

  if (action === 'photo_start') {
    if (gate.draft?.flow_type === 'photo_upload') return resumeDraft(admin, profile, gate.draft)
    return startFlow(admin, profile, 'photo_upload')
  }

  if (action === 'photo_page') {
    if (!gate.draft || gate.draft.flow_type !== 'photo_upload' || gate.draft.current_step !== 'select_site') return [textMsg('請先開始選擇工地。')]
    return promptSelectSite(admin, profile, gate.draft, Number(params.p || 0))
  }

  if (action === 'photo_site') {
    if (!gate.draft || gate.draft.flow_type !== 'photo_upload') {
      return [textMsg('目前沒有進行中的上傳照片流程。請先點「上傳照片」。')]
    }
    return selectPhotoSite(admin, profile, gate.draft, params.id || '')
  }

  if (action === 'photo_type') {
    if (!gate.draft || gate.draft.flow_type !== 'photo_upload') {
      return [textMsg('目前沒有進行中的上傳照片流程。')]
    }
    return selectPhotoType(admin, gate.draft, params.t || '')
  }

  if (action === 'photo_done') {
    if (!gate.draft || gate.draft.flow_type !== 'photo_upload') {
      return [textMsg('目前沒有進行中的上傳照片流程。')]
    }
    return completePhotoBatch(admin, gate.draft)
  }

  if (action === 'todo_done') {
    return completeTodo(admin, profile, params.id || '')
  }

  if (action === 'todo_view') {
    return viewTodo(admin, profile, params.id || '')
  }

  if (action === 'quote_view') {
    return viewQuoteOnLine(admin, profile, params.id || '')
  }

  void lineToken
  return [textMsg('無法處理此操作。')]
}

async function handleImageEvent(
  admin: Sb | null,
  lineToken: string,
  lineUserId: string,
  messageId: string,
  privateChat: boolean,
): Promise<LineMessage[]> {
  if (!admin || !lineUserId) return []
  const profile = await findProfile(admin, lineUserId)
  if (!profile) return privateChat ? [textMsg('已收到您的照片，我們確認後會直接透過 LINE 回覆您。')] : []

  const gate = await prepareActiveDraft(admin, profile)
  if (gate.messages && (gate.age === 'paused' || gate.age === 'expired')) {
    return gate.messages
  }

  if (gate.draft?.flow_type === 'purchase') {
    return handleCashReceiptImage(
      admin,
      lineToken,
      profile,
      gate.draft,
      messageId,
    )
  }

  if (!gate.draft || gate.draft.flow_type !== 'photo_upload') {
    return [
      textMsg(
        '請先從圖文選單點「上傳照片」，選擇工地與類型後再傳圖。\n（直接傳圖不會自動開始新流程，以免覆蓋其他未完成操作。）',
      ),
    ]
  }

  const payload = gate.draft.draft_payload || {}
  if (!payload.siteId || !payload.photoType || !payload.batchId) {
    return [
      textMsg('請先完成工地與照片類型選擇，再傳送照片。'),
      ...(await resumeDraft(admin, profile, gate.draft)),
    ]
  }

  const allowedSites = await photoSites(admin, profile)
  if (!allowedSites.some(site => site.id === String(payload.siteId))) return [textMsg('此工地已停用或無存取權限，請取消後重新選擇。')]
  const result = await storeLineImage(admin, lineToken, profile, messageId, {
    siteId: String(payload.siteId),
    photoType: String(payload.photoType),
    batchId: String(payload.batchId),
  })

  if (!result.ok) {
    const failed = Number(payload.receiveFailed ?? 0) + 1
    await touchDraft(admin, gate.draft.id, {
      current_step: 'receiving',
      draft_payload: { ...payload, receiveFailed: failed },
    })
    return [
      textMsg(`${result.error}\n（目前收圖失敗累計 ${failed} 張；可再傳圖或按取消上傳）`),
    ]
  }

  const count = await countBatchPhotos(admin, gate.draft)
  await touchDraft(admin, gate.draft.id, {})

  return [
    { ...textMsg(`已收到 ${count} 張照片｜${payload.siteName || '工地'}｜${PHOTO_TYPE_LABELS[String(payload.photoType)] || payload.photoType}`),
      quickReply: { items: [
        { type: 'action', action: { type: 'postback', label: '完成上傳', data: 'a=photo_done', displayText: '完成上傳' } },
        { type: 'action', action: { type: 'postback', label: '取消上傳', data: 'a=photo_cancel', displayText: '取消上傳' } },
      ] } },
  ]
}

export async function startFlow(
  admin: Sb,
  profile: Profile,
  flowType: FlowType,
): Promise<LineMessage[]> {
  if (flowType === 'todos') {
    const draft = await createDraft(admin, profile, 'todos', 'listing', {})
    const msgs = await buildTodosMessages(admin, profile)
    await finalizeDraft(admin, draft.id, 'completed')
    return msgs
  }

  if (flowType === 'attendance') {
    return handoffAttendanceToLiff()
  }

  if (flowType === 'purchase') {
    return handoffExpenseToLiff()
  }

  if (flowType === 'location') {
    return handoffLocationToLiff()
  }

  const draft = await createDraft(admin, profile, 'photo_upload', 'select_site', {})
  return promptSelectSite(admin, profile, draft)
}

async function resumeDraft(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  await touchDraft(admin, draft.id, {
    flow_status: draft.flow_status === 'paused' ? 'collecting' : draft.flow_status,
    paused_at: null,
  })

  if (draft.flow_type === 'todos') {
    const msgs = await buildTodosMessages(admin, profile)
    await finalizeDraft(admin, draft.id, 'completed')
    return msgs
  }

  if (draft.flow_type === 'attendance') {
    await finalizeDraft(admin, draft.id, 'cancelled')
    return handoffAttendanceToLiff()
  }

  if (draft.flow_type === 'purchase') {
    await finalizeDraft(admin, draft.id, 'cancelled')
    return handoffExpenseToLiff()
  }

  if (draft.flow_type === 'location') {
    await finalizeDraft(admin, draft.id, 'cancelled')
    return handoffLocationToLiff()
  }

  const step = draft.current_step || 'select_site'
  const payload = draft.draft_payload || {}
  if (step === 'select_site' || !payload.siteId) {
    return promptSelectSite(admin, profile, draft)
  }
  if (step === 'select_type' || !payload.photoType) {
    return promptSelectPhotoType(String(payload.siteName || '—'), profile)
  }
  return [
    flexMenu({
      altText: '繼續上傳照片',
      eyebrow: '上傳照片',
      title: '繼續上傳',
      body: `工地：${payload.siteName || '—'}\n類型：${
        PHOTO_TYPE_LABELS[String(payload.photoType)] || payload.photoType
      }\n已收：${await countBatchPhotos(admin, draft)} 張\n請直接傳圖`,
      buttons: [
        { label: '完成上傳', data: 'a=photo_done', style: 'primary' },
        { label: '取消上傳', data: 'a=photo_cancel', style: 'secondary' },
      ],
    }),
  ]
}

async function handlePhotoText(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  text: string,
): Promise<LineMessage[]> {
  if (/^(完成上傳|完成)$/.test(text)) return completePhotoBatch(admin, draft)
  if (/^(取消上傳|取消)$/.test(text)) {
    return cancelDraftWithCleanup(admin, draft)
  }
  if (/^(繼續上傳|繼續)$/.test(text)) return resumeDraft(admin, profile, draft)

  const type = photoTypeFromInput(text)
  if (type && draft.current_step === 'select_type') {
    return selectPhotoType(admin, draft, type)
  }

  // Numeric site selection 1-N
  const num = Number(text)
  if (Number.isInteger(num) && num >= 1 && draft.current_step === 'select_site') {
    const ids = draft.draft_payload?.photoSiteIds
    const id = Array.isArray(ids) ? ids[num - 1] : undefined
    if (typeof id === 'string') return selectPhotoSite(admin, profile, draft, id)
  }

  return []
}

async function photoSites(admin: Sb, profile: Profile): Promise<Array<{ id: string; name: string }>> {
  const { data: rows, error: siteError } = await admin.from('sites').select('id, name').eq('organization_id', profile.organization_id).in('status', ['active', 'pending_close', 'warranty']).order('updated_at', { ascending: false }).order('id')
  if (siteError) throw new Error('site lookup failed')
  let sites = (rows ?? []).map(s => ({ id: String(s.id), name: String(s.name) }))
  if (!['boss', 'owner', 'admin'].includes(profile.role || '') && !['owner', 'admin'].includes(profile.access_template || '')) {
    const { data: memberships, error } = await admin.from('site_members').select('site_id').eq('organization_id', profile.organization_id).eq('user_id', profile.id)
    if (error) throw new Error('site access lookup failed')
    const allowed = new Set((memberships ?? []).map(r => String(r.site_id)))
    if (allowed.size) sites = sites.filter(site => allowed.has(site.id))
    else {
      const { count, error: countError } = await admin.from('site_members').select('site_id', { count: 'exact', head: true }).eq('organization_id', profile.organization_id)
      if (countError || count === null) throw new Error('site access count failed')
      if (count > 0) sites = []
    }
  }
  const { data } = await admin.from('attendance').select('site_id, clock_in_at').eq('user_id', profile.id).eq('organization_id', profile.organization_id).eq('status', 'clocked_in').maybeSingle()
  const current = data && taipeiDateKey(data.clock_in_at) === taipeiDateKey(new Date().toISOString()) ? data.site_id : null
  if (!current) return sites
  const existing = sites.find((site) => site.id === current)
  if (existing) return [existing, ...sites.filter((site) => site.id !== current)]
  return sites
}

async function promptSelectSite(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  requestedPage = 0,
): Promise<LineMessage[]> {
  const sites = await photoSites(admin, profile)
  if (sites.length === 0) {
    await finalizeDraft(admin, draft.id, 'cancelled')
    return [
      flexMenu({
        altText: '沒有可用工地',
        eyebrow: '上傳照片',
        title: '沒有可用工地',
        body: '請先到工程管家建立工地',
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }

  const page = Number.isSafeInteger(requestedPage) ? Math.max(0, Math.min(requestedPage, Math.ceil(sites.length / 8) - 1)) : 0
  const visible = sites.slice(page * 8, page * 8 + 8)
  await touchDraft(admin, draft.id, { current_step: 'select_site', draft_payload: { ...draft.draft_payload, photoSiteIds: visible.map(site => site.id) } })
  const cards: LineMessage[] = []
  for (let i = 0; i < visible.length; i += 4) {
    cards.push(flexMenu({
      altText: '上傳照片：請選擇工地', eyebrow: '上傳照片', title: '選擇工地',
      body: i === 0 ? '請點選工地名稱，或輸入清單編號。' : '其他工地',
      profile,
      buttons: visible.slice(i, i + 4).map((site, n) => ({ label: `${i+n+1}. ${site.name}`.slice(0, 20), data: `a=photo_site&id=${site.id}`, style: 'secondary' })),
    }))
  }
  cards.push(flexMenu({ altText: '工地清單分頁', eyebrow: '上傳照片', title: `第 ${page + 1} / ${Math.ceil(sites.length / 8)} 頁`, body: '可切換頁面或取消。', profile, buttons: [ ...(page > 0 ? [{ label: '上一頁', data: `a=photo_page&p=${page - 1}` }] : []), ...(page + 1 < Math.ceil(sites.length / 8) ? [{ label: '下一頁', data: `a=photo_page&p=${page + 1}` }] : []), { label: '取消', data: 'a=cancel', style: 'secondary' } ] }))
  return cards
}

function promptSelectPhotoType(siteName: string, profile?: Profile): LineMessage[] {
  return [flexMenu({
    altText: '請選擇照片類型', eyebrow: '上傳照片', title: '選擇照片類型',
    body: `工地：${siteName}\n請選擇本批照片的類型。`, profile,
    buttons: Object.entries(PHOTO_TYPE_LABELS).slice(0, 4).map(([code, label]) => ({ label, data: `a=photo_type&t=${code}`, style: 'secondary' })),
  }), { ...textMsg('也可選擇尚未分類，或取消上傳。'), quickReply: { items: [
    { type: 'action', action: { type: 'postback', label: '尚未分類', data: 'a=photo_type&t=unclassified', displayText: '尚未分類' } },
    { type: 'action', action: { type: 'postback', label: '取消上傳', data: 'a=photo_cancel', displayText: '取消上傳' } },
  ] } }]
}

async function selectPhotoSite(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  siteId: string,
): Promise<LineMessage[]> {
  if (draft.current_step !== 'select_site') return [textMsg('已選擇工地，請繼續目前的上傳流程。')]
  const sites = await photoSites(admin, profile)
  const site = sites.find((s) => s.id === siteId)
  if (!site) return [textMsg('找不到工地，請重新選擇。'), ...(await promptSelectSite(admin, profile, draft))]

  await touchDraft(admin, draft.id, {
    current_step: 'select_type',
    draft_payload: {
      ...draft.draft_payload,
      siteId: site.id,
      siteName: site.name,
    },
  })
  return promptSelectPhotoType(site.name, profile)
}

async function selectPhotoType(
  admin: Sb,
  draft: DraftRow,
  typeCode: string,
): Promise<LineMessage[]> {
  if (draft.current_step !== 'select_type' || !draft.draft_payload?.siteId) return [textMsg('目前無法更換照片類型，請繼續上傳或取消後重新開始。')]
  if (!PHOTO_TYPE_LABELS[typeCode]) {
    return [textMsg('照片類型無效。'), ...promptSelectPhotoType(String(draft.draft_payload.siteName || '—'))]
  }
  const batchId = crypto.randomUUID()
  const payload = {
    ...draft.draft_payload,
    photoType: typeCode,
    batchId,
    photoCount: 0,
  }
  await touchDraft(admin, draft.id, {
    current_step: 'receiving',
    flow_status: 'collecting',
    draft_payload: payload,
  })
  return [
    flexMenu({
      altText: '請傳送照片',
      eyebrow: '上傳照片',
      title: '請傳送照片',
      body: `工地：${payload.siteName}\n類型：${PHOTO_TYPE_LABELS[typeCode]}\n請連續傳圖（可多張）`,
      buttons: [
        { label: '完成上傳', data: 'a=photo_done', style: 'primary' },
        { label: '取消上傳', data: 'a=photo_cancel', style: 'secondary' },
      ],
    }),
  ]
}

export async function refreshPhotoCount(admin: Sb, draft: DraftRow): Promise<void> {
  const count = await countBatchPhotos(admin, draft)
  draft.draft_payload = { ...draft.draft_payload, photoCount: count }
}

async function countBatchPhotos(admin: Sb, draft: DraftRow): Promise<number> {
  const batchId = String(draft.draft_payload?.batchId || '')
  if (!batchId) return 0
  const { count, error } = await admin.from('photo_uploads').select('id', { count: 'exact', head: true }).eq('batch_id', batchId).eq('organization_id', draft.organization_id).eq('uploaded_by', draft.profile_id).in('status', ['pending', 'linked'])
  if (error || count === null) throw new Error('batch count failed')
  return count
}

export async function completePhotoBatch(admin: Sb, draft: DraftRow): Promise<LineMessage[]> {
  const payload = draft.draft_payload || {}
  const batchId = String(payload.batchId ?? '')
  const expected = batchId ? await countBatchPhotos(admin, draft) : 0
  if (!batchId || expected <= 0) {
    return [
      flexMenu({
        altText: '尚未收到照片',
        eyebrow: '上傳照片',
        title: '尚未收到照片',
        body: '請先傳圖，或取消上傳',
        buttons: [
          { label: '取消上傳', data: 'a=photo_cancel', style: 'secondary' },
        ],
      }),
    ]
  }

  const { data: beforeRows, error: beforeError } = await admin
    .from('photo_uploads')
    .select('id, status')
    .eq('batch_id', batchId)
    .eq('organization_id', draft.organization_id)
    .eq('uploaded_by', draft.profile_id)
  if (beforeError) {
    console.warn('[line-webhook] list batch failed', beforeError.message)
    return [
      flexMenu({
        altText: '完成上傳失敗',
        eyebrow: '上傳照片',
        title: '讀取失敗',
        body: '草稿仍保留，請稍後再試完成上傳',
        buttons: [
          { label: '完成上傳', data: 'a=photo_done', style: 'primary' },
          { label: '取消上傳', data: 'a=photo_cancel', style: 'secondary' },
        ],
      }),
    ]
  }

  const pendingCount = (beforeRows ?? []).filter((r) => r.status === 'pending').length
  if (pendingCount > 0) {
    const { error } = await admin
      .from('photo_uploads')
      .update({ status: 'linked' })
      .eq('batch_id', batchId)
    .eq('organization_id', draft.organization_id)
    .eq('uploaded_by', draft.profile_id)
      .eq('status', 'pending')
    if (error) {
      console.warn('[line-webhook] complete batch failed', error.message)
      return [
        flexMenu({
          altText: '完成上傳失敗',
          eyebrow: '上傳照片',
          title: '寫入失敗',
          body: '草稿仍保留，請稍後再試完成上傳',
          buttons: [
            { label: '完成上傳', data: 'a=photo_done', style: 'primary' },
            { label: '取消上傳', data: 'a=photo_cancel', style: 'secondary' },
          ],
        }),
      ]
    }
  }

  const { data: afterRows, error: afterError } = await admin
    .from('photo_uploads')
    .select('id, status')
    .eq('batch_id', batchId)
    .eq('organization_id', draft.organization_id)
    .eq('uploaded_by', draft.profile_id)
  if (afterError) throw new Error('batch verification failed')
  const success = (afterRows ?? []).filter((r) => r.status === 'linked').length
  const stillPending = (afterRows ?? []).filter((r) => r.status === 'pending').length
  const receiveFailed = Number(payload.receiveFailed ?? 0)
  // expected = successfully received into DB; receiveFailed = download/upload failures
  const failed = Math.max(0, expected - success) + Math.max(0, receiveFailed)

  if (stillPending > 0) {
    return [
      flexMenu({
        altText: '部分照片尚未完成',
        eyebrow: '上傳照片',
        title: '部分尚未連結',
        body: `成功：${success} 張\n失敗：${failed} 張\n請再按一次完成上傳，或取消並重傳`,
        buttons: [
          { label: '完成上傳', data: 'a=photo_done', style: 'primary' },
          { label: '取消上傳', data: 'a=photo_cancel', style: 'secondary' },
        ],
      }),
    ]
  }

  await finalizeDraft(admin, draft.id, 'completed')
  const photosUri = `${appBaseUrl()}/photos`
  return [
    flexMenu({
      altText: '上傳完成',
      eyebrow: '上傳照片',
      title: '上傳完成',
      body: `成功：${success} 張\n失敗：${failed} 張\n工地：${payload.siteName}\n類型：${
        PHOTO_TYPE_LABELS[String(payload.photoType)] || payload.photoType
      }`,
      buttons: [{ label: '查看照片', uri: photosUri, style: 'primary' }],
    }),
  ]
}

async function buildQuotesLineMessages(
  admin: Sb,
  profile: Profile,
): Promise<LineMessage[]> {
  const allowedSites = isManagerProfile(profile) ? null : await listSitesForProfile(admin, profile)
  if (allowedSites && !allowedSites.length) return [textMsg('沒有可查詢的報價案件。')]
  let query = admin.from('quotations')
    .select('id, title, quote_number, customer_name, site_address, amount_after_tax, workflow_status, current_version, updated_at')
    .eq('organization_id', profile.organization_id)
  if (allowedSites) query = query.in('project_id', allowedSites.map(site => site.id))
  const { data, error } = await query.order('updated_at', { ascending: false }).limit(10)
  if (error) {
    console.warn('[line-webhook] quotes query failed', error.message)
    return [textMsg('讀取報價失敗，請稍後再試。')]
  }
  const rows = data ?? []
  if (rows.length === 0) {
    return [
      flexMenu({
        altText: '尚無報價案件',
        eyebrow: '報價管理',
        title: '尚無報價案件',
        body: '請到工程管家建立報價案件後再查看',
        buttons: [
          {
            label: '開啟報價',
            uri: `${appBaseUrl()}/quotes`,
            style: 'primary',
          },
        ],
      }),
    ]
  }

  const appBase = appBaseUrl()
  const bubbles = rows.map((q) => {
    const status = String(q.workflow_status || 'editing')
    const total = Number(q.amount_after_tax || 0)
    return actionBubble({
      eyebrow: '報價案件',
      title: String(q.title || '報價').slice(0, 40),
      body: `${q.quote_number || ''}\n客戶：${q.customer_name || '—'}\n總額：NT$${total.toLocaleString()}\n狀態：${status}${
        q.current_version ? ` · v${q.current_version}` : ''
      }`,
      buttons: [
        {
          label: '查看細項',
          data: `a=quote_view&id=${q.id}`,
          style: 'primary',
        },
        {
          label: '開啟匯出',
          uri: `${appBase}/quotes/${q.id}?export=1`,
          style: 'secondary',
        },
      ],
    })
  })

  return [
    {
      type: 'flex',
      altText: `報價案件 ${rows.length} 筆`,
      contents: {
        type: 'carousel',
        contents: bubbles.slice(0, 10),
      },
    },
  ]
}

async function viewQuoteOnLine(
  admin: Sb,
  profile: Profile,
  quoteId: string,
): Promise<LineMessage[]> {
  const allowedSites = isManagerProfile(profile) ? null : await listSitesForProfile(admin, profile)
  if (allowedSites && !allowedSites.length) return [textMsg('找不到此報價案件，或沒有權限。')]
  const { data: quote, error } = await admin
    .from('quotations')
    .select(
      'id, project_id, title, quote_number, customer_name, site_address, amount_after_tax, amount_before_tax, discount, tax_amount, workflow_status, current_version',
    )
    .eq('id', quoteId)
    .eq('organization_id', profile.organization_id)
    .maybeSingle()
  if (error || !quote || (allowedSites && !allowedSites.some(site => site.id === quote.project_id))) {
    return [textMsg('找不到此報價案件，或沒有權限。')]
  }
  const { data: items } = await admin
    .from('quotation_items')
    .select('line_no, kind, description, qty, unit, unit_price, amount')
    .eq('quotation_id', quoteId)
    .order('line_no', { ascending: true })
    .limit(20)
  const lines = (items ?? [])
    .map(
      (i) =>
        `${i.line_no}. ${i.description} ${i.qty}${i.unit} NT$${Number(i.amount).toLocaleString()}`,
    )
    .join('\n')
  return [
    flexMenu({
      altText: `報價 ${quote.title}`,
      eyebrow: '報價細項',
      title: String(quote.title).slice(0, 40),
      body: `${quote.quote_number || ''}\n客戶：${quote.customer_name || '—'}\n地址：${
        quote.site_address || '—'
      }\n小計 NT$${Number(quote.amount_before_tax || 0).toLocaleString()} · 折扣 NT$${Number(
        quote.discount || 0,
      ).toLocaleString()} · 稅額 NT$${Number(quote.tax_amount || 0).toLocaleString()}\n總額 NT$${Number(
        quote.amount_after_tax || 0,
      ).toLocaleString()}\n\n${lines || '（無細項）'}`,
      buttons: [
        {
          label: '匯出報價連結',
          uri: `${appBaseUrl()}/quotes/${quote.id}?export=1`,
          style: 'primary',
        },
        {
          label: '開啟案件',
          uri: `${appBaseUrl()}/quotes/${quote.id}`,
          style: 'secondary',
        },
      ],
    }),
  ]
}

async function buildTodosMessages(admin: Sb, profile: Profile): Promise<LineMessage[]> {
  const { data, error } = await admin
    .from('notices')
    .select('id, title, detail, status, href, created_at')
    .eq('user_id', profile.id)
    .eq('organization_id', profile.organization_id)
    .eq('kind', 'todo')
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(10)

  if (error) {
    console.warn('[line-webhook] todos query failed', error.message)
    return [textMsg('讀取待辦失敗，請稍後再試。')]
  }

  const todos = data ?? []
  if (todos.length === 0) return [textMsg('目前沒有待辦事項')]

  const appBase = appBaseUrl()
  const bubbles = todos.map((t) => todoBubble(t, appBase, profile))
  return [
    {
      type: 'flex',
      altText: `待辦事項 ${todos.length} 筆`,
      contents: {
        type: 'carousel',
        contents: bubbles,
      },
    },
  ]
}

function appBaseUrl(): string {
  const fromEnv = (Deno.env.get('APP_BASE_URL') ?? '').trim().replace(/\/$/, '')
  return fromEnv || 'https://plumber-electrician-seven.vercel.app'
}

function todoViewUri(
  href: string | null | undefined,
  appBase: string,
): string {
  const raw = (href || '/todos').trim()
  if (/^https?:\/\//i.test(raw)) return raw
  const path = raw.startsWith('/') ? raw : `/${raw}`
  return `${appBase}${path}`
}

function todoBubble(
  t: {
    id: string
    title: string
    detail: string | null
    href: string | null
    created_at: string
  },
  appBase: string,
  profile?: Profile,
): Record<string, unknown> {
  const detail = (t.detail || '').slice(0, 120) || '（無說明）'
  const theme = lineTheme(profile)
  return {
    type: 'bubble',
    styles: {
      body: { backgroundColor: theme.surface },
      footer: { backgroundColor: theme.background },
    },
    body: {
      type: 'box',
      layout: 'vertical',
      contents: [
        { type: 'text', text: '待辦', size: 'xs', color: theme.accent },
        {
          type: 'text',
          text: String(t.title).slice(0, 40),
          weight: 'bold',
          size: 'md',
          wrap: true,
          color: LINE_BRAND.text,
        },
        {
          type: 'text',
          text: detail,
          size: 'sm',
          wrap: true,
          color: LINE_BRAND.mutedText,
        },
      ],
      spacing: 'sm',
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: theme.primaryAction,
          action: {
            type: 'postback',
            label: '標記完成',
            data: `a=todo_done&id=${t.id}`,
            displayText: '標記完成',
          },
        },
        {
          type: 'button',
          style: 'secondary',
          action: {
            type: 'uri',
            label: '查看',
            uri: todoViewUri(t.href, appBase),
          },
        },
      ],
    },
  }
}

async function completeTodo(
  admin: Sb,
  profile: Profile,
  todoId: string,
): Promise<LineMessage[]> {
  if (!todoId) return [textMsg('待辦編號無效。')]
  const { data, error } = await admin.rpc('complete_line_todo_atomic', {
    p_id: todoId, p_org: profile.organization_id, p_profile: profile.id, p_line_user_id: profile.line_user_id,
  })
  if (error) {
    console.warn('[line-webhook] complete todo failed', error.message)
    return [textMsg('標記完成失敗，請稍後再試。')]
  }
  if (!data) return [textMsg('找不到此待辦，或無權限操作。')]
  return [textMsg(`已完成：${data.title}\n網站待辦中心會同步更新。`)]
}

async function viewTodo(
  admin: Sb,
  profile: Profile,
  todoId: string,
): Promise<LineMessage[]> {
  const { data, error } = await admin
    .from('notices')
    .select('id, title, detail, href, status, created_at')
    .eq('id', todoId)
    .eq('user_id', profile.id)
    .eq('organization_id', profile.organization_id)
    .maybeSingle()
  if (error || !data) return [textMsg('找不到此待辦。')]
  const href = data.href ? `\n連結：請到工程管家開啟 ${data.href}` : ''
  return [
    textMsg(
      `【${data.title}】\n${data.detail || '（無說明）'}\n狀態：${data.status}${href}`,
    ),
  ]
}

function switchGuardMessages(draft: DraftRow, next: FlowType): LineMessage[] {
  const summary = summarizeDraft(draft)
  return [
    flexMenu({
      altText: '有尚未完成的操作',
      eyebrow: '切換功能',
      title: '有尚未完成的操作',
      body: `${FLOW_LABELS[draft.flow_type]}\n已填寫：${summary.filled}\n尚未完成：${summary.pending}`,
      buttons: [
        {
          label: `取消並${FLOW_LABELS[next]}`.slice(0, 20),
          data: `a=switch&to=${next}`,
          style: 'primary',
        },
        {
          label: `繼續${FLOW_LABELS[draft.flow_type]}`.slice(0, 20),
          data: 'a=resume',
          style: 'secondary',
        },
      ],
    }),
  ]
}

/**
 * Load active draft and apply passive timeout rules on next user action.
 */
async function prepareActiveDraft(
  admin: Sb | null,
  profile: Profile,
): Promise<{
  draft: DraftRow | null
  age: 'fresh' | 'paused' | 'expired' | 'none'
  messages?: LineMessage[]
}> {
  if (!admin) return { draft: null, age: 'none' }
  const draft = await getActiveDraft(admin, profile.line_user_id || '')
  if (!draft) return { draft: null, age: 'none' }
  if (draft.profile_id !== profile.id || draft.organization_id !== profile.organization_id) throw new Error('draft ownership mismatch')

  const age = classifyAge(draft.last_activity_at)
  if (age !== 'expired' && draft.flow_type === 'photo_upload') await refreshPhotoCount(admin, draft)
  if (age === 'fresh') return { draft, age }

  if (age === 'expired') {
    const cleanup = await cleanupDraftMedia(admin, draft)
    if (!cleanup.ok) throw new Error('expired draft cleanup failed')
    const { data: expired, error: expireError } = await admin.rpc('expire_line_draft_atomic', {
      p_id: draft.id, p_org: draft.organization_id, p_profile: draft.profile_id, p_last_activity: draft.last_activity_at,
    })
    if (expireError || expired !== true) throw new Error('expired draft state changed or cleanup unconfirmed')
    const extra = ''
    return {
      draft: null,
      age: 'expired',
      messages: [
        textMsg(`原本未完成的操作已超過保留時間，草稿已清除。${extra}`),
      ],
    }
  }

  // paused band — do NOT bump last_activity_at (would reset the idle clock)
  if (draft.flow_status !== 'paused') {
    const { error } = await admin
      .from('line_flow_drafts')
      .update({
        flow_status: 'paused',
        paused_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', draft.id)
    if (error) throw new Error('draft pause failed')
    draft.flow_status = 'paused'
  }

  const summary = summarizeDraft(draft)
  return {
    draft,
    age: 'paused',
    messages: [
      flexMenu({
        altText: '暫停中的操作',
        eyebrow: '暫停提醒',
        title: '有暫停中的操作',
        body: `類型：${FLOW_LABELS[draft.flow_type]}\n工地：${
          draft.draft_payload?.siteName || '—'
        }\n已填寫：${summary.filled}\n最後操作：${formatTaipei(draft.last_activity_at)}`,
        buttons: [
          { label: '繼續操作', data: 'a=resume', style: 'primary' },
          { label: '取消並開始新功能', data: 'a=cancel', style: 'secondary' },
        ],
      }),
    ],
  }
}

function summarizeDraft(draft: DraftRow): { filled: string; pending: string } {
  const p = draft.draft_payload || {}
  if (draft.flow_type === 'attendance') {
    return {
      filled: p.openShift ? '上班中' : '選單',
      pending: p.selectingSite ? '選擇工地' : '完成打卡操作',
    }
  }
  if (draft.flow_type === 'purchase') {
    const filled: string[] = []
    const pending: string[] = []
    if (p.kind === 'expense') filled.push('支出')
    else if (p.kind === 'receipt') filled.push('收款')
    else pending.push('選擇支出或收款')
    if (p.siteName) filled.push('工地')
    else if (p.kind) pending.push('選擇工地')
    if (p.kind === 'expense') {
      if (p.item) filled.push('項目')
      else if (p.siteName) pending.push('填寫項目')
    } else if (p.kind === 'receipt' && p.sourceNote) {
      filled.push('來源')
    }
    if (p.amount != null) filled.push('金額')
    else if (p.kind === 'expense' ? p.item : p.siteName) pending.push('填寫金額')
    if (Number(p.receiptCount ?? 0) > 0) filled.push(`${p.receiptCount} 張收據`)
    if (p.amount != null) pending.push('確認送出')
    return {
      filled: filled.length ? filled.join('、') : '尚無',
      pending: pending.length ? pending.join('、') : '確認送出',
    }
  }
  if (draft.flow_type === 'location') {
    return {
      filled: draft.current_step === 'await_location' ? '等待分享位置' : '選方式',
      pending:
        draft.current_step === 'select_site'
          ? '選擇工地'
          : draft.current_step === 'await_location'
            ? '分享 LINE 位置'
            : '選擇分享位置或工地',
    }
  }
  if (draft.flow_type !== 'photo_upload') {
    return { filled: '進行中', pending: '完成操作' }
  }
  const filled: string[] = []
  const pending: string[] = []
  if (p.siteName) filled.push('工地')
  else pending.push('選擇工地')
  if (p.photoType) filled.push('照片類型')
  else if (p.siteName) pending.push('選擇照片類型')
  if (Number(p.photoCount ?? 0) > 0) filled.push(`${p.photoCount} 張照片`)
  else if (p.photoType) pending.push('傳送照片')
  if (p.step === 'receiving' || Number(p.photoCount ?? 0) > 0 || p.photoType) {
    pending.push('確認送出')
  }
  return {
    filled: filled.length ? filled.join('、') : '尚無',
    pending: pending.length ? pending.join('、') : '確認送出',
  }
}

async function findProfile(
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

async function requireProfile(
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

async function getActiveDraft(admin: Sb, lineUserId: string): Promise<DraftRow | null> {
  const { data, error } = await admin
    .from('line_flow_drafts')
    .select(
      'id, organization_id, profile_id, line_user_id, flow_type, flow_status, current_step, draft_payload, last_activity_at, paused_at, expires_at',
    )
    .eq('line_user_id', lineUserId)
    .in('flow_status', ['collecting', 'awaiting_confirmation', 'processing', 'paused'])
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) {
    throw new Error('draft lookup failed')
  }
  if (!data) return null
  return {
    ...(data as DraftRow),
    draft_payload: (data.draft_payload as Record<string, unknown>) || {},
  }
}

async function createDraft(
  admin: Sb,
  profile: Profile,
  flowType: FlowType,
  step: string,
  payload: Record<string, unknown>,
): Promise<DraftRow> {
  const { data, error } = await admin
    .from('line_flow_drafts')
    .insert({
      organization_id: profile.organization_id,
      profile_id: profile.id,
      line_user_id: profile.line_user_id,
      flow_type: flowType,
      flow_status: 'collecting',
      current_step: step,
      draft_payload: payload,
      last_activity_at: new Date().toISOString(),
    })
    .select(
      'id, organization_id, profile_id, line_user_id, flow_type, flow_status, current_step, draft_payload, last_activity_at, paused_at, expires_at',
    )
    .single()
  if (error) {
    console.warn('[line-webhook] create draft failed', error.message)
    throw new Error('無法建立流程草稿')
  }
  return {
    ...(data as DraftRow),
    draft_payload: (data.draft_payload as Record<string, unknown>) || {},
  }
}

async function touchDraft(
  admin: Sb,
  draftId: string,
  patch: Partial<{
    flow_status: FlowStatus
    current_step: string | null
    draft_payload: Record<string, unknown>
    paused_at: string | null
    expires_at: string | null
  }>,
): Promise<void> {
  const { error } = await admin
    .from('line_flow_drafts')
    .update({
      ...patch,
      last_activity_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', draftId)
  if (error) throw new Error('draft update failed')
}

async function finalizeDraft(
  admin: Sb,
  draftId: string,
  status: 'completed' | 'cancelled' | 'expired',
): Promise<void> {
  const { error } = await admin
    .from('line_flow_drafts')
    .update({
      flow_status: status,
      current_step: null,
      draft_payload: {},
      paused_at: null,
      expires_at: null,
      last_activity_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', draftId)
  if (error) throw new Error('draft finalization failed')
}

async function listSites(
  admin: Sb,
  organizationId: string,
): Promise<Array<{ id: string; name: string }>> {
  // project_status enum: active | pending_close | closed | warranty (no "archived")
  const { data, error } = await admin
    .from('sites')
    .select('id, name, status')
    .eq('organization_id', organizationId)
    .in('status', ['active', 'pending_close', 'warranty'])
    .order('updated_at', { ascending: false })
    .limit(10)
  if (error) {
    console.warn('[line-webhook] list sites failed', error.message)
    return []
  }
  return (data ?? []).map((s) => ({ id: String(s.id), name: String(s.name) }))
}

/**
 * Hard-delete a photo batch (DB rows + storage). Used by cancel / expire / switch.
 */
export async function deletePhotoBatch(
  admin: Sb,
  batchId: string,
  organizationId: string,
  profileId: string,
): Promise<{ deleted: number; failed: number; error?: string }> {
  if (!batchId) return { deleted: 0, failed: 0 }
  const { data, error } = await admin.rpc('prepare_line_draft_media_delete', {
    p_org: organizationId, p_user: profileId, p_batch: batchId,
  })
  if (error || !Array.isArray(data)) return { deleted: 0, failed: 0, error: '無法確認待刪照片，請人工確認後再取消' }
  const rows = data as Array<{id: string; storage_path: string; object_exists: boolean}>
  if (rows.length === 0) return { deleted: 0, failed: 0 }
  if (rows.some(r => !r.id || !r.storage_path || typeof r.object_exists !== 'boolean') || new Set(rows.map(r => r.id)).size !== rows.length) {
    return { deleted: 0, failed: rows.length, error: '照片刪除清單未確認' }
  }
  const paths = rows.filter(r => r.object_exists).map(r => r.storage_path)
  try {
    const {data:providerMode,error:modeError}=await admin.rpc('r2_media_mode')
    if(modeError||!['legacy','r2'].includes(providerMode))throw Error('media provider unavailable')
    const r2Paths=paths.filter(path=>providerMode==='r2'||path.split('/')[2]==='r2')
    if(r2Paths.length){
      const {deleteVerifiedR2Media}=await import('../_shared/r2_delete.ts')
      const {createR2}=await import('../_shared/r2.ts')
      const transport=createR2()
      for(const path of r2Paths)await deleteVerifiedR2Media(path,
        ()=>admin.rpc('r2_prepare_line_delete',{p_org:organizationId,p_user:profileId,p_batch:batchId,p_path:path}),
        (name,args)=>admin.rpc(name,args),transport)
    }
    const legacyPaths=paths.filter(path=>providerMode==='legacy'&&path.split('/')[2]!=='r2')
    if(legacyPaths.length){
      const {error:storageError}=await admin.storage.from('site-photos').remove(legacyPaths)
      if(storageError)throw Error('legacy delete unconfirmed')
    }
  }catch{
    return { deleted: 0, failed: rows.length, error: '照片檔案刪除未確認，請人工確認後再取消' }
  }
  const { data: deleted, error: confirmError } = await admin.rpc('confirm_line_draft_media_delete', {
    p_org: organizationId, p_user: profileId, p_batch: batchId, p_ids: rows.map(r => r.id),
  })
  if (confirmError || deleted !== rows.length) return { deleted: 0, failed: rows.length, error: '照片資料刪除未確認，請人工確認後再取消' }
  return { deleted, failed: 0 }
}

async function cleanupDraftMedia(
  admin: Sb,
  draft: DraftRow,
): Promise<{ ok: boolean; message?: string }> {
  const payload = draft.draft_payload || {}
  if (draft.flow_type === 'photo_upload') {
    const batchId = String(payload.batchId ?? '')
    if (!batchId) return { ok: true }
    const result = await deletePhotoBatch(admin, batchId, draft.organization_id, draft.profile_id)
    if (result.failed > 0 || result.error) {
      return {
        ok: false,
        message:
          result.error ||
          `尚有 ${result.failed} 張照片未能刪除，請再按「取消上傳」重試`,
      }
    }
    return { ok: true }
  }
  if (draft.flow_type === 'purchase') {
    const paths = Array.isArray(payload.receiptPaths) ? payload.receiptPaths.filter(Boolean) : []
    const batchId = String(payload.batchId ?? '')
    if (!batchId) return paths.length || payload.receiptPhotoPath
      ? { ok: false, message: '舊收據草稿缺少批次識別，請聯絡管理員確認，不會刪除附件' }
      : { ok: true }
    const result = await deletePhotoBatch(admin, batchId, draft.organization_id, draft.profile_id)
    if (result.failed || result.error) return { ok: false, message: result.error || '收據刪除尚未確認' }
    return { ok: true }
  }
  return { ok: true }
}

async function cancelDraftWithCleanup(
  admin: Sb,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const cleanup = await cleanupDraftMedia(admin, draft)
  if (!cleanup.ok) {
    return [
      flexMenu({
        altText: '取消未完成',
        eyebrow: FLOW_LABELS[draft.flow_type],
        title: '刪除未完成',
        body: cleanup.message || '部分資料未能清除，請再試一次取消',
        buttons: [
          {
            label: draft.flow_type === 'photo_upload' ? '再試取消上傳' : '再試取消',
            data:
              draft.flow_type === 'photo_upload' ? 'a=photo_cancel' : 'a=cancel',
            style: 'primary',
          },
          { label: '繼續操作', data: 'a=resume', style: 'secondary' },
        ],
      }),
    ]
  }
  await finalizeDraft(admin, draft.id, 'cancelled')
  if (draft.flow_type === 'photo_upload') {
    return [
      flexMenu({
        altText: '已取消並刪除照片',
        eyebrow: '上傳照片',
        title: '已取消並刪除照片',
        body: '此批次尚未完成的暫存照片已清除；已正式儲存的照片會保留。',
      }),
    ]
  }
  return [
    flexMenu({
      altText: '已取消目前操作',
      eyebrow: '操作取消',
      title: '已取消',
      body: '可再從圖文選單開始新功能',
    }),
  ]
}

export async function storeLineImage(
  admin: Sb | null,
  lineToken: string,
  profile: Profile,
  messageId: string,
  meta: { siteId: string | null; photoType: string; batchId: string },
): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  if (!admin) return { ok: false, error: '收圖失敗：伺服器尚未設定資料庫。' }
  if (!messageId) return { ok: false, error: '收圖失敗：缺少訊息編號。' }

  try {
    const lookup = async () => {
      const { data, error } = await admin.from('photo_uploads').select('storage_path, batch_id').eq('organization_id', profile.organization_id).eq('uploaded_by', profile.id).eq('line_message_id', messageId).maybeSingle()
      if (error) throw new Error('photo lookup failed')
      return data
    }
    const prior = await lookup()
    if (prior) return prior.batch_id === meta.batchId ? { ok: true, path: prior.storage_path } : { ok: false, error: '此照片已在其他批次接收，請重新傳送。' }
    const contentRes = await fetch(`https://api-data.line.me/v2/bot/message/${messageId}/content`, {
      headers: { Authorization: `Bearer ${lineToken}` },
    })
    if (!contentRes.ok) {
      return { ok: false, error: '收圖失敗：無法向 LINE 下載照片。' }
    }

    const contentType = contentRes.headers.get('content-type') || 'image/jpeg'
    const bytes = new Uint8Array(await contentRes.arrayBuffer())
    if (bytes.byteLength === 0) return { ok: false, error: '收圖失敗：檔案是空的。' }
    if (bytes.byteLength > 15 * 1024 * 1024) {
      return { ok: false, error: '收圖失敗：檔案超過 15MB。' }
    }

    const {data:providerMode,error:modeError}=await admin.rpc('r2_media_mode')
    if(modeError||!['legacy','r2'].includes(providerMode))return {ok:false,error:'照片儲存切換中，請稍後重新傳送。'}
    if (providerMode==='r2') {
      const { uploadVerifiedR2Media } = await import('../_shared/r2_upload.ts')
      const { createR2 } = await import('../_shared/r2.ts')
      const { validImage } = await import('../r2-media-upload/handler.ts')
      if (!validImage(bytes, contentType)) return { ok: false, error: '收圖失敗：照片格式無效。' }
      const result = await uploadVerifiedR2Media({
        id: crypto.randomUUID(), organizationId: profile.organization_id, actorId: profile.id,
        siteId: meta.siteId, purpose: 'line_photo', contentType, bytes,
      }, (name, args) => admin.rpc(name, args), createR2())
      const { error: insertError } = await admin.from('photo_uploads').insert({
        organization_id: profile.organization_id, uploaded_by: profile.id, site_id: meta.siteId,
        storage_path: result.objectKey, content_type: contentType, byte_size: result.byteSize,
        line_message_id: messageId, source: 'line', status: 'pending', batch_id: meta.batchId, photo_type: meta.photoType,
      })
      if (insertError) {
        // A committed row may exist even if the response failed. Leave the
        // verified object and reservation for manual reconciliation.
        const existing = await lookup()
        if (existing?.batch_id === meta.batchId && existing.storage_path === result.objectKey) return { ok: true, path: result.objectKey }
        return { ok: false, error: '收圖未確認，請管理員人工查核，不會自動補送。' }
      }
      return { ok: true, path: result.objectKey }
    }

    const ext = contentType.includes('png')
      ? 'png'
      : contentType.includes('webp')
        ? 'webp'
        : 'jpg'
    const path = `${profile.organization_id}/${profile.id}/${crypto.randomUUID()}.${ext}`

    const { error: uploadError } = await admin.storage.from('site-photos').upload(path, bytes, {
      contentType,
      upsert: false,
    })
    if (uploadError) {
      console.warn('[line-webhook] storage upload failed', uploadError.message)
      return { ok: false, error: '收圖失敗：無法存入雲端。' }
    }

    const { error: insertError } = await admin.from('photo_uploads').insert({
      organization_id: profile.organization_id,
      uploaded_by: profile.id,
      site_id: meta.siteId,
      storage_path: path,
      content_type: contentType,
      byte_size: bytes.byteLength,
      line_message_id: messageId,
      source: 'line',
      status: 'pending',
      batch_id: meta.batchId,
      photo_type: meta.photoType,
    })
    if (insertError) {
      // A retry may have succeeded concurrently, or a response may have been lost.
      // Never delete an object that has a committed metadata row.
      const existing = await lookup()
      if (existing?.storage_path !== path) {
        const { error: cleanupError } = await admin.storage.from('site-photos').remove([path])
        if (cleanupError) console.warn('[line-webhook] photo cleanup failed', cleanupError.message)
      }
      if (existing?.batch_id === meta.batchId) return { ok: true, path: existing.storage_path }
      return { ok: false, error: '收圖失敗：寫入資料庫失敗。草稿仍保留，可再傳一次。' }
    }
    return { ok: true, path }
  } catch (err) {
    console.warn('[line-webhook] image threw', String(err).slice(0, 200))
    return { ok: false, error: '收圖失敗：系統例外，請稍後再試。' }
  }
}

function classifyAge(lastActivityAt: string): 'fresh' | 'paused' | 'expired' {
  const t = new Date(lastActivityAt).getTime()
  if (Number.isNaN(t)) return 'expired'
  const age = Date.now() - t
  if (age <= PAUSE_AFTER_MS) return 'fresh'
  if (age <= EXPIRE_AFTER_MS) return 'paused'
  return 'expired'
}

function parseMenuIntent(
  text: string,
): FlowType | 'cancel' | 'resume' | 'open_app' | null {
  const t = text.trim()
  if (!t) return null
  if (/^(取消操作|取消流程|取消)$/.test(t)) return 'cancel'
  if (/^(繼續操作|繼續)$/.test(t)) return 'resume'
  if (/進入工地|工程系統|工程管家主頁|^主頁$/.test(t)) return 'open_app'
  if (/^(上傳照片|傳送照片|傳照片|施工照片|上傳施工照片|施工照片上傳)$/.test(t)) return 'photo_upload'
  if (/待辦事項|我的待辦|^待辦$/.test(t)) return 'todos'
  if (/出勤打卡|上下班|上班打卡|下班打卡|切換工地/.test(t)) return 'attendance'
  if (/紀錄地點|記錄地點|到點打卡|足跡/.test(t)) return 'location'
  if (/^記帳$|支出|收款|採購申請|材料採購|^採購$|支出／收款|支出\/收款/.test(t))
    return 'purchase'
  return null
}

function parsePostbackData(data: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of data.split('&')) {
    const [k, ...rest] = part.split('=')
    if (!k) continue
    out[decodeURIComponent(k)] = decodeURIComponent(rest.join('=') || '')
  }
  return out
}

function photoTypeFromInput(input: string): string | null {
  const t = input.trim()
  if (PHOTO_TYPE_LABELS[t]) return t
  const entry = Object.entries(PHOTO_TYPE_LABELS).find(([, label]) => label === t)
  return entry ? entry[0] : null
}

function textMsg(text: string): LineMessage {
  return { type: 'text', text: text.slice(0, 4000) }
}

type FlexButton = {
  label: string
  data?: string
  uri?: string
  style?: 'primary' | 'secondary'
}

/** Single-card Flex menu (same visual language as 待辦). */
function flexMenu(input: {
  altText: string
  eyebrow: string
  title: string
  body: string
  buttons?: FlexButton[]
  profile?: Profile
}): LineMessage {
  return {
    type: 'flex',
    altText: input.altText.slice(0, 400),
    contents: actionBubble(input),
  }
}

function actionBubble(input: {
  eyebrow: string
  title: string
  body: string
  buttons?: FlexButton[]
  profile?: Profile
}): Record<string, unknown> {
  const theme = lineTheme(input.profile)
  const buttons = (input.buttons ?? []).slice(0, 4).map((b, i) => {
    const style = b.style ?? (i === 0 ? 'primary' : 'secondary')
    const action = b.uri
      ? { type: 'uri', label: b.label.slice(0, 20), uri: b.uri }
      : {
          type: 'postback',
          label: b.label.slice(0, 20),
          data: String(b.data ?? '').slice(0, 300),
          displayText: b.label.slice(0, 20),
        }
    return {
      type: 'button',
      style,
      color: style === 'primary' ? theme.primaryAction : undefined,
      action,
    }
  })

  const bubble: Record<string, unknown> = {
    type: 'bubble',
    styles: {
      body: { backgroundColor: theme.surface },
      footer: { backgroundColor: theme.background },
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        {
          type: 'text',
          text: input.eyebrow.slice(0, 20) || '操作',
          size: 'xs',
          color: theme.accent,
        },
        {
          type: 'text',
          text: input.title.slice(0, 40),
          weight: 'bold',
          size: 'md',
          wrap: true,
          color: LINE_BRAND.text,
        },
        {
          type: 'text',
          text: input.body.slice(0, 400) || ' ',
          size: 'sm',
          wrap: true,
          color: LINE_BRAND.mutedText,
        },
      ],
    },
  }
  if (buttons.length > 0) {
    bubble.footer = {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: buttons,
    }
  }
  return bubble
}

/** Site picker as Flex carousel (one card per site). */
function siteCarousel(input: {
  altText: string
  eyebrow: string
  sites: Array<{ id: string; name: string }>
  actionPrefix: string
  extraButtons?: FlexButton[]
  profile?: Profile
}): LineMessage[] {
  if (input.sites.length === 0) {
    return [
      flexMenu({
        altText: input.altText,
        eyebrow: input.eyebrow,
        title: '沒有可用工地',
        body: '請先到工程管家建立工地。',
        profile: input.profile,
        buttons: input.extraButtons?.length
          ? input.extraButtons
          : [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }

  const bubbles = input.sites.slice(0, 10).map((s) =>
    actionBubble({
      eyebrow: input.eyebrow,
      title: s.name.slice(0, 40),
      body: ' ',
      profile: input.profile,
      buttons: [
        {
          label: '選擇',
          data: `${input.actionPrefix}${s.id}`,
          style: 'primary',
        },
      ],
    }),
  )

  if (input.extraButtons?.length) {
    bubbles.push(
      actionBubble({
        eyebrow: input.eyebrow,
        title: '其他選項',
        body: '不指定工地或取消',
        profile: input.profile,
        buttons: input.extraButtons,
      }),
    )
  }

  return [
    {
      type: 'flex',
      altText: input.altText.slice(0, 400),
      contents: {
        type: 'carousel',
        contents: bubbles.slice(0, 12),
      },
    },
  ]
}

function formatTaipei(iso: string): string {
  try {
    return new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Taipei',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

function formatTaipeiTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Taipei',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

function taipeiDateKey(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(iso))
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? ''
  return `${value('year')}-${value('month')}-${value('day')}`
}

function taipeiDayEndIso(iso: string): string {
  return new Date(`${taipeiDateKey(iso)}T23:59:59+08:00`).toISOString()
}

function extractBindCode(text: string): string | null {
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

async function handleBind(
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

async function syncRichMenuForProfile(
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

// ----- Location footprints (到點打卡／足跡) -----

/**
 * Prefer dedicated LIFF apps (Endpoint = exact page) to avoid double redirect.
 * Fallbacks: shared LIFF_ID with path, then plain site URL.
 */
function locationLiffUri(): string {
  const dedicated = (Deno.env.get('LIFF_ID_LOCATION') ?? '').trim()
  if (dedicated) return `https://liff.line.me/${dedicated}`
  const shared = (Deno.env.get('LIFF_ID') ?? '').trim()
  if (shared) return `https://liff.line.me/${shared}/location`
  return `${appBaseUrl()}/liff/location`
}

function attendanceLiffUri(): string {
  const dedicated = (Deno.env.get('LIFF_ID_ATTENDANCE') ?? '').trim()
  if (dedicated) return `https://liff.line.me/${dedicated}`
  const shared = (Deno.env.get('LIFF_ID') ?? '').trim()
  if (shared) return `https://liff.line.me/${shared}/attendance`
  return `${appBaseUrl()}/liff/attendance`
}

function expenseLiffUri(): string {
  const dedicated = (Deno.env.get('LIFF_ID_EXPENSE') ?? '').trim()
  if (dedicated) return `https://liff.line.me/${dedicated}`
  const shared = (Deno.env.get('LIFF_ID') ?? '').trim()
  if (shared) return `https://liff.line.me/${shared}/expense`
  return `${appBaseUrl()}/liff/expense`
}

function promptNativePhotoUpload(): LineMessage[] {
  return [flexMenu({
    altText: '上傳施工照片',
    eyebrow: '施工照片',
    title: '上傳照片',
    body: '選擇工地及照片類型後，直接在 LINE 聊天室傳送照片。',
    buttons: [{ label: '開始上傳', data: 'a=photo_start', style: 'primary' }],
  })]
}

function handoffAttendanceToLiff(): LineMessage[] {
  return [
    flexMenu({
      altText: '出勤打卡',
      eyebrow: '出勤',
      title: '出勤打卡',
      body: '開啟後即可一鍵上下班。',
      buttons: [
        { label: '開啟出勤', uri: attendanceLiffUri(), style: 'primary' },
      ],
    }),
  ]
}

/** Prefer LIFF GPS page — opens and starts locating immediately. */
function handoffLocationToLiff(): LineMessage[] {
  return [
    flexMenu({
      altText: '紀錄地點',
      eyebrow: '地點',
      title: '紀錄地點',
      body: '開啟後會自動定位。',
      buttons: [
        { label: '開啟定位', uri: locationLiffUri(), style: 'primary' },
      ],
    }),
  ]
}

/** One-page expense/receipt form instead of multi-step chat. */
function handoffExpenseToLiff(): LineMessage[] {
  return [
    flexMenu({
      altText: '記帳',
      eyebrow: '記帳',
      title: '記帳',
      body: '一頁填金額送出，不用一步步輸入。',
      buttons: [
        { label: '開啟記帳', uri: expenseLiffUri(), style: 'primary' },
      ],
    }),
  ]
}

/** Close LINE draft and send URI to LIFF GPS page (no further LINE confirm). */
async function handoffLocationToWeb(
  admin: Sb,
  draft: DraftRow,
): Promise<LineMessage[]> {
  await finalizeDraft(admin, draft.id, 'completed')
  return handoffLocationToLiff()
}

async function promptLocationMethod(_draft: DraftRow): Promise<LineMessage[]> {
  return [
    flexMenu({
      altText: '要如何紀錄目前位置？',
      eyebrow: '紀錄地點',
      title: '要如何紀錄目前位置？',
      body: '外面跑動時可隨手留下足跡；不會自動上下班。選「分享目前位置」後，到網站允許定位即可。',
      buttons: [
        { label: '分享目前位置', data: 'a=loc_share', style: 'primary' },
        { label: '選擇工地', data: 'a=loc_site', style: 'secondary' },
        { label: '取消', data: 'a=cancel', style: 'secondary' },
      ],
    }),
  ]
}

async function handleLocationText(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  text: string,
): Promise<LineMessage[]> {
  if (/分享|目前位置|定位/.test(text)) {
    return handoffLocationToWeb(admin, draft)
  }
  if (/選擇工地|工地/.test(text)) {
    return promptLocationSites(admin, profile, draft)
  }
  if (/取消/.test(text)) {
    await finalizeDraft(admin, draft.id, 'cancelled')
    return [textMsg('已取消地點紀錄。')]
  }
  return promptLocationMethod(draft)
}

async function handleLocationMessage(
  admin: Sb | null,
  lineUserId: string,
  loc: {
    title: string
    address: string
    latitude: number
    longitude: number
  },
): Promise<LineMessage[]> {
  const profile = await requireProfile(admin, lineUserId)
  if ('error' in profile) return [textMsg(profile.error)]
  if (!admin) return [textMsg('伺服器尚未設定資料庫。')]

  const gate = await prepareActiveDraft(admin, profile)
  if (gate.messages && (gate.age === 'paused' || gate.age === 'expired')) {
    return gate.messages
  }
  if (gate.draft && gate.draft.flow_type !== 'location') {
    return switchGuardMessages(gate.draft, 'location')
  }
  let draft = gate.draft
  if (!draft || draft.flow_type !== 'location') {
    draft = await createDraft(admin, profile, 'location', 'await_location', {})
  }

  if (
    !Number.isFinite(loc.latitude) ||
    !Number.isFinite(loc.longitude)
  ) {
    return [
      textMsg('讀不到有效座標，請改選工地或再分享一次位置。'),
      ...(await promptLocationMethod(draft)),
    ]
  }

  const open = await getOpenAttendance(admin, profile.id)
  const label = loc.title || loc.address || '目前位置'
  const now = new Date().toISOString()
  const { error } = await admin.from('location_checkins').insert({
    organization_id: profile.organization_id,
    user_id: profile.id,
    recorded_at: now,
    source: 'line_location',
    site_id: null,
    label,
    address: loc.address || null,
    latitude: loc.latitude,
    longitude: loc.longitude,
    attendance_id: open?.id ?? null,
  })
  if (error) {
    console.warn('[line-webhook] location insert failed', error.message)
    return [textMsg('地點紀錄失敗，請稍後再試。')]
  }

  await finalizeDraft(admin, draft.id, 'completed')
  return [
    flexMenu({
      altText: '地點紀錄完成',
      eyebrow: '紀錄地點',
      title: '地點紀錄完成',
      body: `時間：${formatTaipei(now)}\n位置／工地：${label}`,
    }),
  ]
}

async function promptLocationSites(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const sites = await listSites(admin, profile.organization_id)
  await touchDraft(admin, draft.id, {
    current_step: 'select_site',
    draft_payload: { ...(draft.draft_payload || {}) },
  })
  if (sites.length === 0) {
    return [
      flexMenu({
        altText: '沒有可用工地',
        eyebrow: '紀錄地點',
        title: '沒有可用工地',
        body: '請改用「分享目前位置」，或先到網站建立工地。',
        buttons: [
          { label: '分享目前位置', data: 'a=loc_share', style: 'primary' },
          { label: '取消', data: 'a=cancel', style: 'secondary' },
        ],
      }),
    ]
  }
  return siteCarousel({
    altText: '請選擇工地',
    eyebrow: '紀錄地點',
    sites,
    actionPrefix: 'a=loc_site_pick&id=',
    extraButtons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
  })
}

async function saveLocationBySite(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  siteId: string,
): Promise<LineMessage[]> {
  const sites = await listSites(admin, profile.organization_id)
  const site = sites.find((s) => s.id === siteId)
  if (!site) return [textMsg('找不到該工地，請重新選擇。')]

  const open = await getOpenAttendance(admin, profile.id)
  const now = new Date().toISOString()
  const { error } = await admin.from('location_checkins').insert({
    organization_id: profile.organization_id,
    user_id: profile.id,
    recorded_at: now,
    source: 'line_site',
    site_id: site.id,
    label: site.name,
    address: null,
    latitude: null,
    longitude: null,
    attendance_id: open?.id ?? null,
  })
  if (error) {
    console.warn('[line-webhook] location site insert failed', error.message)
    return [textMsg('地點紀錄失敗，請稍後再試。')]
  }

  await finalizeDraft(admin, draft.id, 'completed')
  return [
    flexMenu({
      altText: '地點紀錄完成',
      eyebrow: '紀錄地點',
      title: '地點紀錄完成',
      body: `時間：${formatTaipei(now)}\n位置／工地：${site.name}`,
    }),
  ]
}

// ----- Phase 2: attendance -----

async function getOpenAttendance(
  admin: Sb,
  userId: string,
): Promise<{
  id: string
  clock_in_at: string
  site_id: string | null
  note: string | null
} | null> {
  const { data, error } = await admin
    .from('attendance')
    .select('id, clock_in_at, site_id, note')
    .eq('user_id', userId)
    .eq('status', 'clocked_in')
    .maybeSingle()
  if (error) {
    console.warn('[line-webhook] open attendance failed', error.message)
    return null
  }

  if (data && taipeiDateKey(data.clock_in_at) < taipeiDateKey(new Date().toISOString())) {
    const { error: closeError } = await admin
      .from('attendance')
      .update({
        status: 'clocked_out',
        clock_out_at: taipeiDayEndIso(data.clock_in_at),
        note: `${data.note ? `${data.note} ` : ''}[跨日自動下班]`,
      })
      .eq('id', data.id)
      .eq('user_id', userId)
      .eq('status', 'clocked_in')
    if (closeError) {
      console.warn('[line-webhook] attendance auto-close failed', closeError.message)
    }
    return null
  }
  return data
}

async function promptAttendanceMenu(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const open = await getOpenAttendance(admin, profile.id)
  await touchDraft(admin, draft.id, {
    current_step: 'menu',
    draft_payload: {
      ...draft.draft_payload,
      openShift: Boolean(open),
      selectingSite: false,
    },
  })

  if (open) {
    const siteLabel = open.site_id
      ? (await listSites(admin, profile.organization_id)).find((s) => s.id === open.site_id)
          ?.name || '未知工地'
      : '尚未登記工地'
    return [
      flexMenu({
        altText: '出勤打卡：上班中',
        profile,
        eyebrow: '出勤打卡',
        title: '目前上班中',
        body: `上班時間：${formatTaipei(open.clock_in_at)}\n目前工地：${siteLabel}\n切換工地會新增一筆到訪紀錄`,
        buttons: [
          { label: '下班打卡', data: 'a=att_out', style: 'primary' },
          { label: '切換工地', data: 'a=att_site', style: 'secondary' },
          { label: '取消', data: 'a=cancel', style: 'secondary' },
        ],
      }),
    ]
  }

  return [
    flexMenu({
      altText: '出勤打卡：未上班',
      profile,
      eyebrow: '出勤打卡',
      title: '目前未上班',
      body: '請選擇要進行的操作',
      buttons: [
        { label: '一鍵上班', data: 'a=att_in', style: 'primary' },
        { label: '取消', data: 'a=cancel', style: 'secondary' },
      ],
    }),
  ]
}

async function handleAttendanceText(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  text: string,
): Promise<LineMessage[]> {
  if (/一鍵上班|上班/.test(text)) return clockInLine(admin, profile, draft)
  if (/下班/.test(text)) return clockOutLine(admin, profile, draft)
  if (/切換工地|補登工地/.test(text)) {
    return promptAttendanceSite(admin, profile, draft)
  }
  const num = Number(text)
  if (
    Number.isInteger(num) &&
    num >= 1 &&
    draft.current_step === 'select_site'
  ) {
    const sites = await listSites(admin, profile.organization_id)
    const site = sites[num - 1]
    if (site) return assignAttendanceSite(admin, profile, draft, site.id)
  }
  return promptAttendanceMenu(admin, profile, draft)
}

async function clockInLine(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const open = await getOpenAttendance(admin, profile.id)
  if (open) {
    return [
      textMsg('你已在上班中，請先下班或切換工地。'),
      ...(await promptAttendanceMenu(admin, profile, draft)),
    ]
  }

  const now = new Date().toISOString()
  const { data, error } = await admin
    .from('attendance')
    .insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      status: 'clocked_in',
      clock_in_at: now,
    })
    .select('id, clock_in_at')
    .single()
  if (error) {
    console.warn('[line-webhook] clock in failed', error.message)
    return [textMsg('上班打卡失敗，請稍後再試。草稿仍保留。')]
  }

  // Clock-in itself finishes the draft — site pick is optional and must not block other LINE features.
  await finalizeDraft(admin, draft.id, 'completed')

  const timeLabel = formatTaipeiTime(String(data.clock_in_at))
  const sites = await listSites(admin, profile.organization_id)
  if (sites.length === 0) {
    return [
      textMsg(
        `上班打卡完成｜${timeLabel}\n目前沒有可選工地，可稍後到網站建立後再切換。`,
      ),
    ]
  }

  return [
    textMsg(
      `上班打卡完成｜${timeLabel}\n如要登記目前工地，請直接選擇：`,
    ),
    ...siteCarousel({
      altText: '選擇目前工地',
      profile,
      eyebrow: '出勤打卡',
      sites,
      actionPrefix: 'a=att_site_pick&id=',
    }),
  ]
}

async function clockOutLine(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const open = await getOpenAttendance(admin, profile.id)
  if (!open) {
    await finalizeDraft(admin, draft.id, 'cancelled')
    return [textMsg('目前沒有進行中的班次。')]
  }

  const now = new Date().toISOString()
  const { error } = await admin
    .from('attendance')
    .update({ status: 'clocked_out', clock_out_at: now })
    .eq('id', open.id)
    .eq('user_id', profile.id)
  if (error) {
    console.warn('[line-webhook] clock out failed', error.message)
    return [textMsg('下班打卡失敗，請稍後再試。')]
  }

  await finalizeDraft(admin, draft.id, 'completed')
  return [
    flexMenu({
      altText: '下班打卡完成',
      profile,
      eyebrow: '出勤打卡',
      title: '下班打卡完成',
      body: `時間：${formatTaipei(now)}\n今天的出勤紀錄已保存。`,
    }),
  ]
}

async function promptAttendanceSite(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const open = await getOpenAttendance(admin, profile.id)
  if (!open) {
    return [
      flexMenu({
        altText: '請先上班',
        profile,
        eyebrow: '出勤打卡',
        title: '請先上班',
        body: '選擇工地前需先完成上班打卡',
        buttons: [{ label: '回出勤選單', data: 'a=resume', style: 'primary' }],
      }),
    ]
  }

  const sites = await listSites(admin, profile.organization_id)
  await touchDraft(admin, draft.id, {
    current_step: 'select_site',
    draft_payload: { ...draft.draft_payload, openShift: true, selectingSite: true },
  })

  return siteCarousel({
    altText: '請選擇工地',
    profile,
    eyebrow: '切換工地',
    sites,
    actionPrefix: 'a=att_site_pick&id=',
    extraButtons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
  })
}

async function assignAttendanceSite(
  admin: Sb,
  profile: Profile,
  draft: DraftRow | null,
  siteId: string,
): Promise<LineMessage[]> {
  const open = await getOpenAttendance(admin, profile.id)
  if (!open) return [textMsg('請先上班再選擇工地。')]

  const sites = await listSites(admin, profile.organization_id)
  const site = sites.find((s) => s.id === siteId)
  if (!site) {
    return [
      textMsg('找不到工地。'),
      ...(draft
        ? await promptAttendanceSite(admin, profile, draft)
        : siteCarousel({
            altText: '請選擇工地',
            eyebrow: '出勤打卡',
            sites,
            actionPrefix: 'a=att_site_pick&id=',
          })),
    ]
  }

  const now = new Date().toISOString()
  const { data, error } = await admin.rpc('assign_attendance_site_line_atomic', {
    p_user_id: profile.id,
    p_org_id: profile.organization_id,
    p_site_id: site.id,
    p_expected_attendance_id: open.id,
  })
  if (error || !data || data.id !== open.id || data.site_id !== site.id) {
    console.warn('[line-webhook] atomic assign site failed', error?.message)
    return [textMsg('工地與到訪紀錄未確認完成，請重新查詢後再操作。')]
  }

  if (draft) await finalizeDraft(admin, draft.id, 'completed')
  return [
    flexMenu({
      altText: `已登記工地：${site.name}`,
      profile,
      eyebrow: '出勤打卡',
      title: '已登記工地到訪',
      body: `工地：${site.name}\n時間：${formatTaipei(now)}\n（每次切換都會新增一筆到訪紀錄）`,
    }),
  ]
}

// ----- V1.0: field cash (expense / receipt) — flow_type remains "purchase" for menu/DB -----

function promptCashKind(): LineMessage[] {
  return [
    flexMenu({
      altText: '記帳',
      eyebrow: '記帳',
      title: '選擇回報類型',
      body: '寫入現場支出或收款回報（非舊採購單）。未達管理員設定門檻的小額支出可自動確認。',
      buttons: [
        { label: '支出回報', data: 'a=cash_kind&k=expense', style: 'primary' },
        { label: '收款回報', data: 'a=cash_kind&k=receipt', style: 'secondary' },
        { label: '取消', data: 'a=cancel', style: 'secondary' },
      ],
    }),
  ]
}

async function selectCashKind(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  kind: string,
): Promise<LineMessage[]> {
  if (kind !== 'expense' && kind !== 'receipt') {
    return [textMsg('類型無效。'), ...promptCashKind()]
  }
  await touchDraft(admin, draft.id, {
    current_step: 'select_site',
    draft_payload: { kind, receiptPaths: [], receiptCount: 0 },
  })
  return promptCashSiteFor(admin, profile, {
    ...draft,
    current_step: 'select_site',
    draft_payload: { kind, receiptPaths: [], receiptCount: 0 },
  })
}

async function promptCashSiteFor(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const sites = await listSitesForProfile(admin, profile)
  const miscBtn = {
    label: '雜項（加油／餐飲等）',
    data: 'a=cash_misc',
    style: 'primary' as const,
  }
  if (sites.length === 0) {
    return [
      flexMenu({
        altText: '選擇歸屬',
        profile,
        eyebrow: '記帳',
        title: '沒有可選工地',
        body: '可改走雜項（加油、買飯、飲料、臨時支援），或請管理員在網站指派工地權限。',
        buttons: [
          miscBtn,
          { label: '取消', data: 'a=cancel', style: 'secondary' },
        ],
      }),
    ]
  }
  return siteCarousel({
    altText: '選擇工地或雜項',
    profile,
    eyebrow: '記帳',
    sites: sites.slice(0, 9),
    actionPrefix: 'a=cash_site&id=',
    extraButtons: [
      miscBtn,
      { label: '取消', data: 'a=cancel', style: 'secondary' },
    ],
  })
}

async function selectCashMisc(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  void profile
  const kind = String(draft.draft_payload?.kind || '')
  const nextPayload = {
    ...draft.draft_payload,
    misc: true,
    siteId: null,
    siteName: '雜項（無工地）',
    locationText: null,
  }
  if (kind === 'expense') {
    await touchDraft(admin, draft.id, {
      current_step: 'enter_item',
      draft_payload: nextPayload,
    })
    return [
      flexMenu({
        altText: '請輸入雜項項目',
        eyebrow: '支出回報',
        title: '雜項：輸入項目',
        body: '例如：加油／買飯／飲料／臨時支援\n直接以文字回覆',
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }
  await touchDraft(admin, draft.id, {
    current_step: 'enter_location',
    draft_payload: nextPayload,
  })
  return promptCashLocation(draft, nextPayload)
}

function promptCashLocation(
  draft: DraftRow,
  payload?: Record<string, unknown>,
): LineMessage[] {
  const p = payload || draft.draft_payload || {}
  const kindLabel = p.kind === 'receipt' ? '收款回報' : '支出回報'
  return [
    flexMenu({
      altText: '請輸入地點（可跳過）',
      eyebrow: kindLabel,
      title: '雜項：地點（可選）',
      body: '可輸入地點文字（例如：中油忠孝站），或回覆「跳過」',
      buttons: [
        { label: '跳過', data: 'a=cash_loc_skip', style: 'primary' },
        { label: '取消', data: 'a=cancel', style: 'secondary' },
      ],
    }),
  ]
}

async function skipCashLocation(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  void profile
  const payload = { ...(draft.draft_payload || {}), locationText: null }
  const kind = String(payload.kind || '')
  if (kind === 'expense') {
    await touchDraft(admin, draft.id, {
      current_step: 'enter_amount',
      draft_payload: payload,
    })
    return [
      flexMenu({
        altText: '請輸入金額',
        eyebrow: '支出回報',
        title: '請輸入金額',
        body: `項目：${payload.item || '—'}\n請以文字回覆數字（新台幣，例如 800）`,
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }
  await touchDraft(admin, draft.id, {
    current_step: 'enter_amount',
    draft_payload: payload,
  })
  return [
    flexMenu({
      altText: '請輸入收款金額',
      eyebrow: '收款回報',
      title: '請輸入金額',
      body: '可選：先傳來源說明文字；或直接輸入數字金額（例如 5000）',
      buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
    }),
  ]
}

async function selectCashSite(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  siteId: string,
): Promise<LineMessage[]> {
  const sites = await listSitesForProfile(admin, profile)
  const site = sites.find((s) => s.id === siteId)
  if (!site) {
    return [
      textMsg('找不到工地或無權限。'),
      ...(await promptCashSiteFor(admin, profile, draft)),
    ]
  }
  const kind = String(draft.draft_payload?.kind || '')
  const nextPayload = {
    ...draft.draft_payload,
    misc: false,
    siteId: site.id,
    siteName: site.name,
    locationText: null,
  }
  if (kind === 'expense') {
    await touchDraft(admin, draft.id, {
      current_step: 'enter_item',
      draft_payload: nextPayload,
    })
    return [
      flexMenu({
        altText: '請輸入支出項目',
        eyebrow: '支出回報',
        title: '請輸入支出項目',
        body: `工地：${site.name}\n直接以文字回覆項目名稱（例如：五金材料）`,
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }
  await touchDraft(admin, draft.id, {
    current_step: 'enter_amount',
    draft_payload: nextPayload,
  })
  return [
    flexMenu({
      altText: '請輸入收款金額',
      eyebrow: '收款回報',
      title: '請輸入金額',
      body: `工地：${site.name}\n可選：先傳來源說明文字；或直接輸入數字金額（例如 5000）`,
      buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
    }),
  ]
}

async function handlePurchaseText(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  text: string,
): Promise<LineMessage[]> {
  const step = draft.current_step || 'select_kind'
  const payload = draft.draft_payload || {}

  if (step === 'select_kind' || step === 'select_mode') {
    if (/支出/.test(text)) return selectCashKind(admin, profile, draft, 'expense')
    if (/收款/.test(text)) return selectCashKind(admin, profile, draft, 'receipt')
    return promptCashKind()
  }

  if (step === 'select_site') {
    if (/雜項|加油|買飯|飲料|臨時支援|無工地/.test(text)) {
      return selectCashMisc(admin, profile, draft)
    }
    const num = Number(text)
    if (Number.isInteger(num) && num >= 1) {
      const sites = await listSitesForProfile(admin, profile)
      const site = sites[num - 1]
      if (site) return selectCashSite(admin, profile, draft, site.id)
    }
    return promptCashSiteFor(admin, profile, draft)
  }

  if (step === 'enter_item') {
    const item = text.trim()
    if (item.length < 2) {
      return [
        flexMenu({
          altText: '項目太短',
          eyebrow: '支出回報',
          title: '項目太短',
          body: '請再輸入一次（至少 2 字）',
          buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
        }),
      ]
    }
    const nextPayload = { ...payload, item }
    if (payload.misc) {
      await touchDraft(admin, draft.id, {
        current_step: 'enter_location',
        draft_payload: nextPayload,
      })
      return promptCashLocation(
        { ...draft, current_step: 'enter_location', draft_payload: nextPayload },
        nextPayload,
      )
    }
    await touchDraft(admin, draft.id, {
      current_step: 'enter_amount',
      draft_payload: nextPayload,
    })
    return [
      flexMenu({
        altText: '請輸入金額',
        eyebrow: '支出回報',
        title: '請輸入金額',
        body: `項目：${item}\n請以文字回覆數字（新台幣，例如 800）`,
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }

  if (step === 'enter_location') {
    if (/^(跳過|不用|無)$/.test(text.trim())) {
      return skipCashLocation(admin, profile, draft)
    }
    const locationText = text.trim()
    if (locationText.length < 1) return promptCashLocation(draft)
    const nextPayload = { ...payload, locationText }
    await touchDraft(admin, draft.id, {
      current_step: 'enter_amount',
      draft_payload: nextPayload,
    })
    if (payload.kind === 'expense') {
      return [
        flexMenu({
          altText: '請輸入金額',
          eyebrow: '支出回報',
          title: '請輸入金額',
          body: `項目：${payload.item || '—'}\n地點：${locationText}\n請以文字回覆數字（例如 800）`,
          buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
        }),
      ]
    }
    return [
      flexMenu({
        altText: '請輸入收款金額',
        eyebrow: '收款回報',
        title: '請輸入金額',
        body: `地點：${locationText}\n可選：先傳來源說明；或直接輸入數字（例如 5000）`,
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }

  if (step === 'enter_amount') {
    const asAmount = Number(String(text).replace(/[,，元$NTD\s]/gi, ''))
    if (Number.isFinite(asAmount) && asAmount > 0) {
      const amount = Math.round(asAmount * 100) / 100
      await touchDraft(admin, draft.id, {
        current_step: 'attach_receipt',
        draft_payload: { ...payload, amount },
      })
      return promptAttachReceipt({
        ...draft,
        current_step: 'attach_receipt',
        draft_payload: { ...payload, amount },
      })
    }
    if (payload.kind === 'receipt' && text.trim().length >= 1) {
      await touchDraft(admin, draft.id, {
        current_step: 'enter_amount',
        draft_payload: { ...payload, sourceNote: text.trim() },
      })
      return [
        flexMenu({
          altText: '請輸入收款金額',
          eyebrow: '收款回報',
          title: '請輸入金額',
          body: `來源：${text.trim()}\n請以文字回覆數字（例如 5000）`,
          buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
        }),
      ]
    }
    return [
      flexMenu({
        altText: '金額無效',
        eyebrow: '記帳',
        title: '金額無效',
        body: '請輸入大於 0 的數字（例如 800）',
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }

  if (step === 'attach_receipt') {
    if (/跳過|不用|無收據/.test(text)) return promptCashConfirm(admin, draft)
    if (/確認|送出|是/.test(text)) return submitFieldCash(admin, profile, draft)
    return promptAttachReceipt(draft)
  }

  if (step === 'confirm') {
    if (/確認|送出|是/.test(text)) return submitFieldCash(admin, profile, draft)
    if (/取消/.test(text)) {
      return cancelDraftWithCleanup(admin, draft)

    }
    return promptCashConfirm(admin, draft)
  }

  return resumePurchase(admin, profile, draft)
}

function promptAttachReceipt(draft: DraftRow): LineMessage[] {
  const p = draft.draft_payload || {}
  const count = Number(p.receiptCount ?? 0)
  return [
    flexMenu({
      altText: '上傳收據照片（可選）',
      eyebrow: p.kind === 'receipt' ? '收款回報' : '支出回報',
      title: '上傳收據／憑證（可選）',
      body: `金額：NT$${Number(p.amount || 0).toLocaleString()}\n已收：${count} 張\n可直接傳圖；或跳過後確認送出`,
      buttons: [
        { label: '跳過，去確認', data: 'a=cash_receipt_skip', style: 'primary' },
        { label: '取消', data: 'a=cancel', style: 'secondary' },
      ],
    }),
  ]
}

async function handleCashReceiptImage(
  admin: Sb | null,
  lineToken: string,
  profile: Profile,
  draft: DraftRow,
  messageId: string,
): Promise<LineMessage[]> {
  const step = draft.current_step || ''
  const payload = draft.draft_payload || {}
  if (step !== 'attach_receipt' && step !== 'confirm') {
    return [
      textMsg('請先完成類型、工地與金額，再到「上傳收據」步驟再傳圖。'),
      ...(await resumePurchase(admin!, profile, draft)),
    ]
  }
  if (!payload.misc && !payload.siteId) {
    return [textMsg('缺少工地，請重新開始。')]
  }
  const batchId = String(payload.batchId || crypto.randomUUID())
  const result = await storeLineImage(admin, lineToken, profile, messageId, {
    siteId: payload.siteId ? String(payload.siteId) : null,
    photoType: 'unclassified',
    batchId,
  })
  if (!result.ok) return [textMsg(result.error)]

  const paths = Array.isArray(payload.receiptPaths)
    ? [...(payload.receiptPaths as string[])]
    : []
  paths.push(result.path)
  const count = paths.length
  await touchDraft(admin!, draft.id, {
    current_step: 'attach_receipt',
    draft_payload: {
      ...payload,
      batchId,
      receiptPaths: paths,
      receiptCount: count,
      receiptPhotoPath: paths[0] ?? null,
    },
  })
  return [
    flexMenu({
      altText: `已加入第 ${count} 張收據`,
      eyebrow: '記帳',
      title: `已加入第 ${count} 張收據`,
      body: '可繼續傳圖，或跳過／確認送出',
      buttons: [
        { label: '去確認送出', data: 'a=cash_receipt_skip', style: 'primary' },
        { label: '取消', data: 'a=cancel', style: 'secondary' },
      ],
    }),
  ]
}

async function promptCashConfirm(
  admin: Sb,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const p = draft.draft_payload || {}
  await touchDraft(admin, draft.id, {
    current_step: 'confirm',
    draft_payload: p,
  })
  const kindLabel = p.kind === 'receipt' ? '收款' : '支出'
  const locLine = p.locationText ? `\n地點：${p.locationText}` : ''
  return [
    flexMenu({
      altText: `請確認${kindLabel}`,
      eyebrow: '記帳',
      title: `請確認${kindLabel}`,
      body: `類型：${kindLabel}\n歸屬：${p.siteName || '—'}${locLine}\n${
        p.kind === 'expense' ? `項目：${p.item || '—'}` : `來源：${p.sourceNote || '—'}`
      }\n金額：NT$${Number(p.amount || 0).toLocaleString()}\n收據：${
        Number(p.receiptCount ?? 0)
      } 張`,
      buttons: [
        { label: '確認送出', data: `a=cash_confirm&id=${draft.id}`, style: 'primary' },
        { label: '取消', data: 'a=cancel', style: 'secondary' },
      ],
    }),
  ]
}

async function resumePurchase(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const step = draft.current_step || 'select_kind'
  if (step === 'select_kind' || step === 'select_mode') return promptCashKind()
  if (step === 'select_site') return promptCashSiteFor(admin, profile, draft)
  if (step === 'enter_item') {
    return [
      flexMenu({
        altText: '請輸入支出項目',
        eyebrow: '支出回報',
        title: '請輸入支出項目',
        body: draft.draft_payload?.misc
          ? '例如：加油／買飯／飲料／臨時支援'
          : '直接以文字回覆項目名稱',
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }
  if (step === 'enter_location') return promptCashLocation(draft)
  if (step === 'enter_amount') {
    return [
      flexMenu({
        altText: '請輸入金額',
        eyebrow: '記帳',
        title: '請輸入金額',
        body: '直接以文字回覆數字（新台幣）',
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }
  if (step === 'attach_receipt') return promptAttachReceipt(draft)
  return promptCashConfirm(admin, draft)
}

async function listSitesForProfile(
  admin: Sb,
  profile: Profile,
): Promise<Array<{ id: string; name: string }>> {
  const all = await listSites(admin, profile.organization_id)
  if (['boss', 'owner', 'admin'].includes(profile.role || '') || ['owner', 'admin'].includes(profile.access_template || '')) {
    return all
  }
  const { data, error } = await admin
    .from('site_members')
    .select('site_id')
    .eq('user_id', profile.id)
    .eq('organization_id', profile.organization_id)
  if (error) throw new Error('site access lookup failed')
  const allowed = new Set((data ?? []).map((r) => String(r.site_id)))
  if (allowed.size > 0) {
    return all.filter((s) => allowed.has(s.id))
  }
  // No personal rows: if org never assigned anyone, keep open access
  const { count, error: countError } = await admin
    .from('site_members')
    .select('site_id', { count: 'exact', head: true })
    .eq('organization_id', profile.organization_id)
  if (countError || count === null) throw new Error('site access count failed')
  if (count === 0) return all
  return []
}

export async function submitFieldCash(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const { data, error } = await admin.rpc('submit_line_cash_atomic', {
    p_draft_id: draft.id, p_org: profile.organization_id, p_user: profile.id, p_line_user_id: profile.line_user_id,
  })
  if (error || !data || !data.id || !['expense', 'receipt'].includes(data.kind)) {
    console.warn('[line-webhook] cash submission not confirmed', error?.code)
    return [textMsg('記帳結果尚未確認，請先查看收支紀錄，再確認原草稿；舊版未完成草稿請聯絡管理員。')]
  }
  const expensesUri = `${appBaseUrl()}/expenses`
  const isExpense = data.kind === 'expense'
  const needsReview = data.status === 'pending_review'
  return [
    flexMenu({
      altText: isExpense ? (needsReview ? '已送出支出（待審核）' : '已建立支出') : '已送出收款（待確認）',
      eyebrow: isExpense ? '支出回報' : '收款回報',
      title: isExpense ? (needsReview ? '已送出（待審核）' : '已建立（小額免審）') : '已送出（待管理員確認）',
      body: `${isExpense ? '「'+data.item+'」\n' : ''}金額 NT$${Number(data.amount).toLocaleString()}\n歸屬：${data.placeLabel}\n狀態：${data.status}`,
      buttons: [{ label: '查看收支', uri: expensesUri, style: 'primary' }],
    }),
  ]
}

async function verifyLineSignature(body: string, signature: string, channelSecret: string) {
  if (!signature) return false
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(channelSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    )
    const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))
    const digest = btoa(String.fromCharCode(...new Uint8Array(mac)))
    if (digest.length !== signature.length) return false
    let out = 0
    for (let i = 0; i < digest.length; i++) out |= digest.charCodeAt(i) ^ signature.charCodeAt(i)
    return out === 0
  } catch {
    return false
  }
}

async function replyMessages(token: string, replyToken: string, messages: LineMessage[]) {
  try {
    const res = await fetch('https://api.line.me/v2/bot/message/reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        replyToken,
        messages: messages.slice(0, 5),
      }),
    })
    if (!res.ok) {
      console.warn('[line-webhook] reply failed', res.status, await res.text().catch(() => ''))
      return false
    }
    return true
  } catch (err) {
    console.warn('[line-webhook] reply threw', String(err).slice(0, 200))
    return false
  }
}

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
