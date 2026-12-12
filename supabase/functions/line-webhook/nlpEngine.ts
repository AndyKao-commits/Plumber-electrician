/**
 * 工程管家語意引擎第一階段：純判斷，無網路、資料庫或業務寫入。
 * 規則為程式碼白名單；後續管理資料不可注入正規表示式或執行能力。
 */
export type IntentId = 'attendance.clock_in' | 'attendance.clock_out' |
  'expense.create' | 'expense.advance' | 'receipt.create' |
  'todo.create' | 'todo.query' | 'site.query' | 'quote.query' | 'photo.upload' | 'location.record'

export type SemanticStatus = 'recognized' | 'needs_clarification' | 'unknown'
export interface SemanticAction {
  intent: IntentId
  score: number // 排序用規則分數，不是正確機率
  matchedRules: string[]
  slots: {
    amount?: number
    date?: string
    time?: string
    siteHint?: string
    item?: string
    quantity?: number
    unit?: string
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
  'receipt.create', 'todo.create', 'todo.query', 'site.query', 'quote.query', 'photo.upload', 'location.record',
])
function compileRules(managed: readonly ManagedSemanticRule[]): Rule[] {
  return managed.slice(0, 100).flatMap(row => {
    if (!row.enabled || !ALLOWED_INTENTS.has(row.intentId) ||
      !['intent', 'synonym', 'example'].includes(row.kind) ||
      !Number.isInteger(row.priority) || Math.abs(row.priority) > 100) return []
    const term = normalizeWorkText(row.term)
    if (term.length < 2 || term.length > 80) return []
    return [{ id: row.intentId, terms: [term],
      weight: (RULES.find(rule => rule.id === row.intentId)?.weight ?? 4) + row.priority / 100,
      exact: row.kind === 'example' }]
  })
}
const RULES: readonly Rule[] = [
  { id: 'photo.upload', terms: [
    '上傳照片', '傳送照片', '傳照片', '施工照片上傳', '上傳施工照片',
    '幫我傳照片', '幫我上傳照片', '我要傳照片', '我要上傳施工照片', '拍施工照片',
    '照片傳上去', '工地照片上傳',
  ], weight: 5 },
  { id: 'location.record', terms: [
    '紀錄地點', '記錄地點', '登記地點', '施工地點紀錄', '記一下位置',
    '我要紀錄地點', '幫我記位置', '到點打卡', '留下施工位置', '記錄施工地點', '紀錄施工地點',
  ], weight: 5 },
  { id: 'expense.advance', terms: [
    '代墊', '先墊', '我先付', '自己先付', '我墊的', '墊錢',
    '我先墊付', '錢我先墊', '先用我的錢', '我自己先刷卡', '這筆我代墊', '先刷我的卡',
    '我墊付了', '材料錢我先出', '這筆先算我墊的', '我先出材料錢',
    '我先掏腰包', '自己掏腰包', '先從我口袋出', '我先刷自己的卡', '這筆我先付掉', '我自己墊上',
    '我先付材料款', '我先付這筆', '我墊了材料錢', '這筆先我付', '用我自己的錢先付', '我先刷卡代墊', '我自己先出材料費', '材料費我先墊', '油錢我先墊', '我幫公司先付', '員工先墊付', '錢是我先出的',
  ], weight: 6 },
  { id: 'receipt.create', terms: [
    '收款', '收到錢', '客人付款', '客人付錢', '客戶付款', '收到款',
    '客戶付了', '收到工程款', '收到訂金', '收到尾款', '業主付錢了', '收到款項',
    '客人匯款了', '業主匯款', '客人付訂金', '已收尾款',
    '客人錢進來了', '款項入帳了', '尾款進來了', '訂金入帳', '客戶轉帳了', '收到業主轉帳',
    '客人匯錢了', '客戶已轉帳', '業主已付款', '收到客戶款項', '收到工程尾款', '收到工程訂金', '工程款入帳', '款收到了', '客人給錢了', '收到現金款', '收到轉帳款', '訂金收到了', '尾款收到了', '客戶打款了',
  ], weight: 5 },
  { id: 'expense.create', terms: [
    '支出', '買', '購買', '花了', '花費', '記支出',
    '登記材料費', '記油錢', '記一筆材料支出', '新增費用', '買材料費用', '報材料支出',
    '材料費支出', '支出一筆', '付了材料費', '登記油錢',
    '記一筆油錢', '油錢支出', '今天買了材料', '材料款支出', '登記停車費', '支出停車費',
    '記材料錢', '登記電線費', '買了水管要記帳', '幫我記這筆支出', '開銷記一筆', '材料費記帳', '油資支出', '停車費記帳', '工具費支出', '午餐費支出', '這筆算支出', '我買了材料', '新增支出紀錄', '付款買材料',
  ], weight: 4 },
  { id: 'attendance.clock_out', terms: [
    '下班', '收工', '收班', '做完了',
    '下工', '打卡收工', '今天下工', '準備下班', '結束工作', '已經下班',
    '打下班卡', '今天收工了', '我下工了', '下班了',
    '收工囉', '打下班卡囉', '今天的工做完了', '工作結束了', '今天工做完了',
    '我下班了', '幫我打下班卡', '我要打下班卡', '下班卡打一下', '收工打卡', '下工打卡', '工地收工了', '今天施工結束', '今天工作結束', '今天先下班', '打卡離場', '結束出勤', '出勤結束', '今天打卡下班',
  ], weight: 5 },
  { id: 'attendance.clock_in', terms: [
    '上班', '開工', '上工', '打卡上班', '開始工作',
    '到班', '開始出勤', '今天出工', '打卡開工', '開始施工',
    '打上班卡', '今天開工了', '上班了', '開始做工',
    '進場開工', '開工囉', '報到上班', '出勤開始', '今天開始上工', '我要上班打卡',
    '我上班了', '今天開始上班', '我要打上班卡', '幫我打上班卡', '上班卡打一下', '現場開工了', '今天開始施工', '打卡進場', '上工打卡', '報到開工', '工地開工', '開工打卡', '出勤打卡', '開始上班囉',
  ], weight: 5 },
  { id: 'todo.create', terms: [
    '新增待辦', '加入待辦', '記得要', '提醒我', '待辦事項',
    '新增工作事項', '幫我記一件事', '加到待辦', '列入待辦', '建立待辦', '記個待辦',
    '幫我記待辦', '待辦加一筆',
    '幫我加待辦', '幫我記一下待辦', '待辦記一下', '記一個工作事項',
    '幫我加一個待辦', '幫我新增待辦', '待辦幫我記', '記在待辦', '加入工作清單', '工作事項加一筆', '記下待辦', '幫我列個待辦', '新增一個待辦', '提醒我一下',
  ], weight: 3 },
  { id: 'todo.query', terms: [
    '查待辦', '查詢待辦', '待辦有哪些', '我的待辦',
    '查工作清單', '看待辦清單', '我還有什麼待辦', '列出待辦', '查看待辦', '今天待辦有什麼',
    '待辦還有什麼', '看今天的待辦',
    '手上還有什麼待辦', '幫我看待辦', '待辦清單給我', '工作清單有什麼',
    '今天有什麼待辦', '我有哪些待辦', '待辦列給我', '我的工作清單', '查我的工作清單', '待辦查一下', '明天待辦有哪些', '列出工作事項', '看我的待辦', '查看工作清單',
  ], weight: 4 },
  { id: 'site.query', terms: [
    '查工程', '查工地', '看工地', '查案件', '查詢案件', '工程進度', '案件進度', '施工資訊',
    '查施工案件', '查看工程資料', '看案件資訊', '查工地清單', '查工程進度', '查看施工地點',
    '看工程資料', '工地進度', '查施工進度', '案件資料',
    '工地現在做到哪', '案件做到哪了', '看施工進度', '這案子的進度', '工地資料給我',
    '這個工地進度', '看工地狀況', '工地狀況如何', '查工程資訊', '查案件資料', '工程案件查一下', '施工進度如何', '這案做到哪裡', '工地資料查一下', '案件清單給我', '目前有哪些工地', '看看工程進度',
  ], weight: 4 },
  { id: 'quote.query', terms: [
    '查報價', '查詢報價', '看報價', '報價單', '報價資料',
    '查估價單', '查看報價內容', '查工程報價', '看案件報價', '找報價單', '報價有哪些',
    '看估價單', '估價單', '查報價內容', '看工程報價',
    '這案報多少', '報價多少', '估價多少', '報價內容給我', '找估價單', '工程估價資料',
    '我要看報價單', '看看報價單', '估價單給我看', '查一下估價', '查一下報價', '工程報價查一下', '這案估價多少', '報價金額多少', '客戶報價單', '找工程估價', '查舊報價', '歷史報價查詢',
  ], weight: 4 },
]
/** Display-only inventory; managed rules remain separate in Supabase. */
export function listBuiltInTerms(): ReadonlyArray<{ intent: IntentId; terms: readonly string[] }> {
  return RULES.map(rule => ({ intent: rule.id, terms: [...rule.terms] }))
}
const WRITE_INTENTS = new Set<IntentId>([
  'attendance.clock_in', 'attendance.clock_out', 'expense.create', 'expense.advance',
  'receipt.create', 'todo.create', 'photo.upload', 'location.record',
])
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
  const before = text.slice(0, matches[0].index ?? 0).trimEnd()
  if (/[負-]$/.test(before)) return { ambiguous: true }
  if (!raw) return { ambiguous: false }
  const base = /^[0-9]/.test(raw) ? Number(raw.replaceAll(',', '')) : parseChineseInteger(raw)
  const amount = base === undefined ? NaN : base * (unit === '萬' ? 10000 : unit === '千' ? 1000 : 1)
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 100000000) return { ambiguous: true }
  return { amount, ambiguous: false }
}

// 只在購買句中擷取「品項 + 明示價格」。省略元時仍須有明確的價格位置。
const PURCHASE_DETAIL = /(?:購買|買)(?:了)?\s*([\p{Script=Han}A-Za-z0-9][\p{Script=Han}A-Za-z0-9/. -]{0,39}?)\s*(?:花了?|花費|用了?|付了?|總共|共)?\s*(?:NT\$|\$|新台幣)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?|[零〇一二兩三四五六七八九十百千萬]+)\s*(萬|千)?\s*(元|塊錢?)?(?=$|[,，。!！?？又和]|我先|自己先|先墊|代墊|\s+(?:$|[,，。!！?？又和]|我先|自己先|先墊|代墊))/giu

const QUANTITY_SUFFIX = /^(.+?)\s*([0-9]{1,4}|[一二兩三四五六七八九十百千]{1,6})\s*(公尺|公斤|公升|支|個|包|捲|卷|箱|組|套|米|條|顆|片|台|只|袋|桶|罐|盤)$/u

function parsePurchaseItem(value: string): { item: string; quantity?: number; unit?: string } {
  const match = value.trim().match(QUANTITY_SUFFIX)
  if (!match) return { item: value.trim() }
  const quantity = /^[0-9]/.test(match[2]) ? Number(match[2]) : parseChineseInteger(match[2])
  if (!quantity || !Number.isSafeInteger(quantity) || quantity > 9999) return { item: value.trim() }
  return { item: match[1].trim(), quantity, unit: match[3] }
}

function extractPurchaseDetails(text: string): { item?: string; quantity?: number; unit?: string; amount?: number; ambiguous: boolean } {
  const matches = [...text.matchAll(PURCHASE_DETAIL)]
  if (matches.length !== 1) return { ambiguous: matches.length > 1 }
  const match = matches[0]
  const item = match[1]?.trim()
  const raw = match[2]
  if (!item || !raw || !/[\p{Script=Han}A-Za-z]/u.test(item)) return { ambiguous: false }
  const parsedItem = parsePurchaseItem(item)
  // 同句後面另有數字或中文數字時，不擅自把第一筆當總價。
  const after = text.slice((match.index ?? 0) + match[0].length)
  if (/[0-9零〇一二兩三四五六七八九十百千萬]/.test(after)) return { ...parsedItem, ambiguous: true }
  if (/^[0-9]$/.test(raw) && !match[4]) return { ...parsedItem, ambiguous: true }
  const money = extractAmount(raw + (match[3] ?? '') + '元')
  return { ...parsedItem, amount: money.amount, ambiguous: money.ambiguous }
}

function taipeiDate(now: Date, offset = 0): string {
  const shifted = new Date(now.getTime() + offset * 86400000)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(shifted)
}

function validCalendarDate(year: number, month: number, day: number): string | undefined {
  if (year < 1912 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return undefined
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return undefined
  return [year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-')
}

export function extractDate(text: string, now: Date): string | undefined {
  const relative = text.match(/前天|昨天|今天|明天|後天/g) ?? []
  const absolute = [...text.matchAll(/(?:西元)?(20\d{2}|19\d{2})[\/.年-](\d{1,2})[\/.月-](\d{1,2})日?|民國(\d{2,3})年(\d{1,2})月(\d{1,2})日?/g)]
  if (relative.length + absolute.length !== 1) return undefined
  if (relative.length) {
    const offsets: Record<string, number> = { 前天: -2, 昨天: -1, 今天: 0, 明天: 1, 後天: 2 }
    const term = relative[0]
    if (!term) return undefined
    const offset = offsets[term]
    if (offset === undefined) return undefined
    return taipeiDate(now, offset)
  }
  const found = absolute[0]
  if (found[1]) return validCalendarDate(Number(found[1]), Number(found[2]), Number(found[3]))
  return validCalendarDate(Number(found[4]) + 1911, Number(found[5]), Number(found[6]))
}

export function extractTime(text: string): string | undefined {
  const clock = [...text.matchAll(/(?:^|[^0-9:])([01]?\d|2[0-3]):([0-5]\d)(?![0-9:])/g)]
  const verbal = [...text.matchAll(/(上午|早上|下午|晚上|中午|凌晨)\s*(\d{1,2}|[一二兩三四五六七八九十]{1,3})點(半|(?:[0-5]?\d|[零〇一二兩三四五六七八九十]{1,3})分?)?(?![0-9零〇一二兩三四五六七八九十半分刻點幾])/g)]
  if (clock.length + verbal.length !== 1) return undefined
  if (clock.length) return String(Number(clock[0][1])).padStart(2, '0') + ':' + clock[0][2]
  const [, period, rawHour, minuteText] = verbal[0]
  const hour = /^\d/.test(rawHour) ? Number(rawHour) : parseChineseInteger(rawHour)
  if (hour === undefined || hour < 1 || hour > 12 || (period === '晚上' && hour === 12)) return undefined
  let adjusted = hour
  if (period === '下午' || period === '晚上') adjusted = hour === 12 ? 12 : hour + 12
  if (period === '上午' || period === '早上' || period === '凌晨') adjusted = hour === 12 ? 0 : hour
  if (period === '中午' && hour !== 12) return undefined
  const rawMinute = minuteText?.replace('分', '')
  const minute = minuteText === '半' ? 30 : rawMinute
    ? /^\d/.test(rawMinute) ? Number(rawMinute) : parseChineseInteger(rawMinute)
    : 0
  if (minute === undefined || !Number.isInteger(minute) || minute < 0 || minute > 59) return undefined
  return String(adjusted).padStart(2, '0') + ':' + String(minute).padStart(2, '0')
}

function hasExplicitTime(text: string): boolean {
  return /(?:上午|早上|下午|晚上|中午|凌晨)\s*(?:\d{1,2}|[一二兩三四五六七八九十]{1,3})點|\d{1,2}:\d{2}/.test(text)
}

function distinctHits(text: string, rule: Rule): string[] {
  const matches = rule.terms.filter(term =>
    rule.exact || (rule.id === 'attendance.clock_out' && term === '做完了')
      ? text === term : text.includes(term))
  const occupied: Array<[number, number]> = []
  return [...matches].sort((a, b) => b.length - a.length).filter(term => {
    const start = text.indexOf(term)
    const end = start + term.length
    if (occupied.some(([from, to]) => start < to && from < end)) return false
    occupied.push([start, end])
    return true
  })
}

function parseClause(text: string, now: Date, rules: readonly Rule[]): SemanticAction[] {
  // 否定與取消語句保守處理，避免「不要下班」誤觸發。
  if (/(?:沒有|沒|未|無|不要|別|取消|不用|不想|尚未|還沒).{0,8}(?:上班|下班|收工|收班|開工|上工|打卡|記帳|收款|收到錢|照片|上傳|傳照片|紀錄地點|記錄地點|客人付款|客人付錢|客戶付款|代墊|先墊|先付|墊錢|買|花了|待辦|查工程|查工地|查案件|查報價)/.test(text)) return []
  // 明確的待辦開頭表示後續文字是事項內容，不把內文「買」當作支出。
  const taskText = text.replace(/^(?:今天|明天|後天)\s*/, '')
  const taskPrefix = RULES.find(rule => rule.id === 'todo.create')?.terms.reduce<string | undefined>(
    (best, term) => taskText.startsWith(term) && (!best || term.length > best.length) ? term : best, undefined)
  const taskDirective = Boolean(taskPrefix)
  const scored = rules.filter(rule => !taskDirective || rule.id === 'todo.create').map(rule => {
    const hits = distinctHits(text, rule)
    return { rule, hits, score: hits.length ? rule.weight + hits.length + Math.max(...hits.map(term => term.length)) / 100 : 0 }
  }).filter(candidate => candidate.score > 0)
  if (!scored.length) return []
  // 未來計畫與請人購買不是已發生的打卡或帳務紀錄。
  if (!taskDirective && scored.some(({ rule }) => WRITE_INTENTS.has(rule.id)) &&
    (/^(?:明天|後天)/.test(text) || /^(?:請|請幫我|幫我)(?:去)?買/.test(text))) return []
  // 報價和工程資料的修改尚未開放語意操作，不將其錯認為查詢。
  if (!taskDirective && /^(?:我要|幫我)?(?:新增|修改|更新|刪除|作廢|取消|建立|製作).{0,12}(?:報價單|估價單|工程進度|案件資料)/.test(text)) return []
  // 詢問與查閱不等於新增或打卡；未提供對應查詢功能時保持未知。
  if (scored.some(({ rule }) => WRITE_INTENTS.has(rule.id)) &&
    (/[?？]/.test(text) || /嗎[。.!！]?$/.test(text) ||
      /^(?:查|查詢|查看|看|找|搜尋|統計)/.test(text))) return []
  // 新增詞彙也須受否定保護；不把「不要結束工作」解讀為下班。
  const negation = /(?:沒有|沒|未|無|不要|別|取消|不用|不想|尚未|還沒|不).{0,8}$/
  if (scored.some(({ hits }) => hits.some(term => {
    const position = text.indexOf(term)
    return position >= 0 && negation.test(text.slice(Math.max(0, position - 12), position))
  }))) return []
  scored.sort((a, b) => b.score - a.score)
  const best = scored[0]
  const top = scored.filter(candidate => {
    if (candidate.score === best.score) return true
    const isAdvanceAndExpense = [best.rule.id, candidate.rule.id].includes('expense.advance') &&
      [best.rule.id, candidate.rule.id].includes('expense.create')
    return Math.floor(best.score) - Math.floor(candidate.score) <= 1 &&
      WRITE_INTENTS.has(best.rule.id) && WRITE_INTENTS.has(candidate.rule.id) &&
      best.rule.id !== candidate.rule.id && !isAdvanceAndExpense
  })
  const winners = top.filter((candidate, index) =>
    top.findIndex(other => other.rule.id === candidate.rule.id) === index)
  const differentIntents = new Set(winners.map(candidate => candidate.rule.id))
  const ambiguousIntent = differentIntents.size > 1
  return winners.map(({ rule, hits, score }) => {
    const slots: SemanticAction['slots'] = {}
    const missing: string[] = []
    const ambiguities: string[] = ambiguousIntent ? ['多種操作相近，請選擇'] : []
    if (rule.id === 'expense.advance' || rule.id === 'expense.create' || rule.id === 'receipt.create') {
      const purchase = rule.id === 'receipt.create'
        ? { item: undefined, amount: undefined, ambiguous: false }
        : extractPurchaseDetails(text)
      const money = extractAmount(text)
      const amount = money.amount ?? purchase.amount
      if (amount !== undefined && !purchase.ambiguous) slots.amount = amount
      else missing.push('amount')
      if (money.ambiguous || purchase.ambiguous) ambiguities.push('金額有多個或格式不明')
      slots.date = extractDate(text, now)
      slots.time = extractTime(text)
      if (!slots.time && hasExplicitTime(text)) ambiguities.push('時間有多個或格式不明')
      if (!slots.date) missing.push('date')
      const site = text.match(/(?:在|於|今天|昨天|明天)\s*([\p{Script=Han}A-Za-z0-9]{2,20}?)(?:工地|案件|買|購買|收款|收到)/u)
      if (site?.[1]) slots.siteHint = site[1]
      // siteHint 只是文字，不能視為已授權的案件 ID。
      missing.push('siteId')
      if (rule.id !== 'receipt.create') {
        if (purchase.item) slots.item = purchase.item
        else missing.push('item')
        if (purchase.quantity !== undefined && purchase.unit) {
          slots.quantity = purchase.quantity
          slots.unit = purchase.unit
        }
      }
    }
    if (rule.id === 'attendance.clock_in' || rule.id === 'attendance.clock_out') {
      slots.date = extractDate(text, now)
      slots.time = extractTime(text)
      if (!slots.time && hasExplicitTime(text)) ambiguities.push('時間有多個或格式不明')
    }
    if (rule.id === 'photo.upload') missing.push('siteId', 'photos')
    if (rule.id === 'location.record') missing.push('location')
    if (rule.id === 'todo.create') {
      const task = taskPrefix ? taskText.slice(taskPrefix.length).replace(/^\s*[:：]?\s*/, '').trim() : ''
      if (task && !['一下', '一下子'].includes(task)) slots.task = task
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
  const clauses = normalizedText.split(/(?:然後|另外|還要|接著|順便|並且|也幫我)/).map(v => v.trim()).filter(Boolean)
  const rules = [...RULES, ...compileRules(managedRules)]
  const actions = clauses.flatMap(clause => parseClause(clause, now, rules))
  if (!actions.length) return { status: 'unknown', normalizedText, actions: [], reason: '尚無符合的規則' }
  return {
    status: actions.some(a => a.missing.length || a.ambiguities.length) ? 'needs_clarification' : 'recognized',
    normalizedText, actions,
  }
}
