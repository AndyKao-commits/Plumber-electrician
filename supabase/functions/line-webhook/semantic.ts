import type { LineMessage, Profile, Sb } from './types.ts'
import { type ManagedSemanticRule, type SemanticAction, understandWorkText } from './nlpEngine.ts'
import { attendanceLiffUri, expenseLiffUri, handoffLocationToLiff, liffSharedUri, locationLiffUri, promptNativePhotoUpload, withSafePrefill } from './navigation.ts'
import { buildQuotesLineMessages } from './quotes.ts'
import { buildTodosMessages } from './todos.ts'
import { flexMenu, textMsg } from './messages.ts'
import { listSitesForProfile } from './sites.ts'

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
