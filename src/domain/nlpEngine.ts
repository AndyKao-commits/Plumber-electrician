/**
 * 工程管家語意引擎第一階段：純判斷，無網路、資料庫或業務寫入。
 * 規則為程式碼白名單；後續管理資料不可注入正規表示式或執行能力。
 */
export type IntentId = 'attendance.clock_in' | 'attendance.clock_out' |
  'expense.create' | 'expense.advance' | 'receipt.create' |
  'todo.create' | 'todo.query' | 'site.query' | 'quote.query'

export type SemanticStatus = 'recognized' | 'needs_clarification' | 'unknown'
export interface SemanticAction {
  intent: IntentId
  score: number // 排序用規則分數，不是正確機率
  matchedRules: string[]
  slots: {
    amount?: number
    date?: string
    siteHint?: string
    item?: string
    task?: string
  }
  missing: string[]
  ambiguities: string[]
  /** 第一階段絕不產生可直接執行的指令。 */
  execution: 'none'
}
export interface SemanticResult {
  status: SemanticStatus
  normalizedText: string
  actions: SemanticAction[]
  reason?: string
}

export interface ManagedSemanticRule {
  kind: 'intent' | 'synonym' | 'example'
  intentId: IntentId
  term: string
  priority: number
  enabled: boolean
}
type Rule = { id: IntentId; terms: readonly string[]; weight: number; exact?: boolean }
const ALLOWED_INTENTS = new Set<IntentId>([
  'attendance.clock_in', 'attendance.clock_out', 'expense.create', 'expense.advance',
  'receipt.create', 'todo.create', 'todo.query', 'site.query', 'quote.query',
])
function compileRules(managed: readonly ManagedSemanticRule[]): Rule[] {
  return managed.slice(0, 100).flatMap(row => {
    if (!row.enabled || !ALLOWED_INTENTS.has(row.intentId) ||
      !['intent', 'synonym', 'example'].includes(row.kind) ||
      !Number.isInteger(row.priority) || Math.abs(row.priority) > 100) return []
    const term = normalizeWorkText(row.term)
    if (term.length < 2 || term.length > 80) return []
    return [{ id: row.intentId, terms: [term], weight: 4 + row.priority / 100, exact: row.kind === 'example' }]
  })
}
const RULES: readonly Rule[] = [
  { id: 'expense.advance', terms: ['代墊', '先墊', '我先付', '墊錢'], weight: 6 },
  { id: 'receipt.create', terms: ['收款', '收到錢', '客人付款', '收到款'], weight: 5 },
  { id: 'expense.create', terms: ['支出', '買', '購買', '花了', '花費'], weight: 4 },
  { id: 'attendance.clock_out', terms: ['下班', '收工', '做完了'], weight: 5 },
  { id: 'attendance.clock_in', terms: ['上班', '開工', '開始工作'], weight: 5 },
  { id: 'todo.create', terms: ['新增待辦', '記得要', '提醒我', '待辦事項'], weight: 3 },
  { id: 'todo.query', terms: ['查待辦', '待辦有哪些', '我的待辦'], weight: 4 },
  { id: 'site.query', terms: ['查工程', '查工地', '工程進度', '施工資訊'], weight: 4 },
  { id: 'quote.query', terms: ['查報價', '報價單', '報價資料'], weight: 4 },
]
const MAX_LENGTH = 500
const MONEY = /(?:nt\$|\$|新台幣)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?|[零〇一二兩三四五六七八九十百千萬]+)\s*(萬|千)?\s*(?:元|塊|塊錢)/i
const CHINESE_DIGITS: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 萬: 10000 }

export function normalizeWorkText(input: string): string {
  return input.normalize('NFKC').replace(/\s+/g, ' ').trim()
}

function parseChineseInteger(value: string): number | undefined {
  // 「一百二」可能指 102 或 120；不替帳務猜金額。
  if (/[百千萬][一二兩三四五六七八九]$/.test(value)) return undefined
  let section = 0, total = 0, digit = 0
  for (const char of value) {
    if (char in CHINESE_DIGITS) digit = CHINESE_DIGITS[char]
    else if (char === '萬') {
      total += (section + digit || 1) * 10000
      section = 0
      digit = 0
    } else if (char in UNITS) {
      section += (digit || 1) * UNITS[char]
      digit = 0
    } else return undefined
  }
  return total + section + digit
}

export function extractAmount(text: string): { amount?: number; ambiguous: boolean } {
  const matches = [...text.matchAll(new RegExp(MONEY.source, 'gi'))]
  if (matches.length !== 1) return { ambiguous: matches.length > 1 }
  const [, raw, unit] = matches[0]
  if (!raw) return { ambiguous: false }
  const base = /^[0-9]/.test(raw) ? Number(raw.replaceAll(',', '')) : parseChineseInteger(raw)
  const amount = base === undefined ? NaN : base * (unit === '萬' ? 10000 : unit === '千' ? 1000 : 1)
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 100000000) return { ambiguous: true }
  return { amount, ambiguous: false }
}

function taipeiDate(now: Date, offset = 0): string {
  const shifted = new Date(now.getTime() + offset * 86400000)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(shifted)
}

export function extractDate(text: string, now: Date): string | undefined {
  const relative = text.match(/今天|昨天|明天/g)
  if (!relative || new Set(relative).size !== 1) return undefined
  return taipeiDate(now, relative[0] === '昨天' ? -1 : relative[0] === '明天' ? 1 : 0)
}

function parseClause(text: string, now: Date, rules: readonly Rule[]): SemanticAction[] {
  // 否定與取消語句保守處理，避免「不要下班」誤觸發。
  if (/(?:不要|別|取消|不用|不想|尚未|還沒).{0,8}(?:上班|下班|收工|開工|記帳|收款|代墊|待辦)/.test(text)) return []
  const scored = rules.map(rule => {
    const hits = rule.terms.filter(term => rule.exact ? text === term : text.includes(term))
    return { rule, hits, score: hits.length ? rule.weight + hits.length : 0 }
  }).filter(candidate => candidate.score > 0)
  if (!scored.length) return []
  scored.sort((a, b) => b.score - a.score)
  const top = scored.filter(candidate => candidate.score === scored[0].score)
  const winners = top.filter((candidate, index) =>
    top.findIndex(other => other.rule.id === candidate.rule.id) === index)
  const differentIntents = new Set(winners.map(candidate => candidate.rule.id))
  const ambiguousIntent = differentIntents.size > 1
  return winners.map(({ rule, hits, score }) => {
    const slots: SemanticAction['slots'] = {}
    const missing: string[] = []
    const ambiguities: string[] = ambiguousIntent ? ['多個意圖同分，請選擇操作'] : []
    if (rule.id === 'expense.advance' || rule.id === 'expense.create' || rule.id === 'receipt.create') {
      const money = extractAmount(text)
      if (money.amount !== undefined) slots.amount = money.amount
      else missing.push('amount')
      if (money.ambiguous) ambiguities.push('金額有多個或格式不明')
      slots.date = extractDate(text, now)
      if (!slots.date) missing.push('date')
      const site = text.match(/(?:在|於|今天|昨天|明天)\s*([\p{Script=Han}A-Za-z0-9]{2,20}?)(?:工地|案件|買|購買|收款|收到)/u)
      if (site?.[1]) slots.siteHint = site[1]
      // siteHint 只是文字，不能視為已授權的案件 ID。
      missing.push('siteId')
      if (rule.id !== 'receipt.create') {
        const item = text.match(/(?:買|購買)\s*([^,，。 ]{1,30}?)(?:花了|花費|[0-9零〇一二兩三四五六七八九十百千萬])/u)
        if (item?.[1]) slots.item = item[1]
        else missing.push('item')
      }
    }
    if (rule.id === 'todo.create') {
      const task = text.replace(/^(?:新增待辦|記得要|提醒我|待辦事項)\s*/, '').trim()
      if (task && task !== text) slots.task = task
      else missing.push('task')
    }
    return { intent: rule.id, score, matchedRules: hits, slots, missing, ambiguities, execution: 'none' }
  })
}

/** 由受信任的呼叫方提供時間；不從使用者文字或 AI 猜造正式時間。 */
export function understandWorkText(input: string, now = new Date(), managedRules: readonly ManagedSemanticRule[] = []): SemanticResult {
  if (typeof input !== 'string' || input.length > MAX_LENGTH || !Number.isFinite(now.getTime())) {
    return { status: 'unknown', normalizedText: '', actions: [], reason: '輸入過長或格式無效' }
  }
  const normalizedText = normalizeWorkText(input)
  if (!normalizedText) return { status: 'unknown', normalizedText, actions: [], reason: '沒有輸入內容' }
  const clauses = normalizedText.split(/(?:然後|另外|還要|接著)/).map(v => v.trim()).filter(Boolean)
  const rules = [...RULES, ...compileRules(managedRules)]
  const actions = clauses.flatMap(clause => parseClause(clause, now, rules))
  if (!actions.length) return { status: 'unknown', normalizedText, actions: [], reason: '尚無符合的規則' }
  return {
    status: actions.some(a => a.missing.length || a.ambiguities.length) ? 'needs_clarification' : 'recognized',
    normalizedText, actions,
  }
}
