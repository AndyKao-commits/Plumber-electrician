import { describe, expect, it } from 'vitest'
import { extractAmount, extractDate, extractTime, listBuiltInTerms, normalizeWorkText, understandWorkText } from './nlpEngine'

const now = new Date('2026-12-09T17:30:00Z') // 台灣 12/10 01:30

describe('工程管家第一階段語意判斷', () => {
  it('標準化全形文字並只產生待確認代墊資料', () => {
    const result = understandWorkText('今天錦州街買水管花了八百塊，我先墊的。', now)
    expect(result.status).toBe('needs_clarification')
    expect(result.actions).toHaveLength(1)
    expect(result.actions[0]).toMatchObject({
      intent: 'expense.advance', execution: 'none',
      slots: { amount: 800, date: '2026-12-10', siteHint: '錦州街', item: '水管' },
      missing: ['siteId'],
    })
    expect(normalizeWorkText('ＡＢＣ　１２３')).toBe('ABC 123')
  })

  it('不把否定的打卡句當成操作', () => {
    expect(understandWorkText('不要下班', now).status).toBe('unknown')
    expect(understandWorkText('還沒收工', now).actions).toHaveLength(0)
  })

  it('辨識多個操作但不執行', () => {
    const result = understandWorkText('開工然後查報價', now)
    expect(result.actions.map(a => a.intent)).toEqual(['attendance.clock_in', 'quote.query'])
    expect(result.actions.every(a => a.execution === 'none')).toBe(true)
  })

  it('遇到不完整或多筆金額要詢問', () => {
    const missing = understandWorkText('我先墊錢', now)
    expect(missing.actions[0].missing).toContain('amount')
    const ambiguous = understandWorkText('買水管花了800元和電線200元', now)
    expect(ambiguous.actions[0].ambiguities).toContain('金額有多個或格式不明')
    expect(understandWorkText('買水管花了一百二塊', now).actions[0].ambiguities).toContain('金額有多個或格式不明')
  })

  it('自訂規則僅以受限字面詞比對，不產生執行指令', () => {
    const rules = [
      { kind: 'synonym' as const, intentId: 'attendance.clock_out' as const, term: '打烊', priority: 0, enabled: true },
      { kind: 'synonym' as const, intentId: 'attendance.clock_in' as const, term: '秘密詞', priority: 0, enabled: false },
    ]
    expect(understandWorkText('打烊', now, rules).actions).toMatchObject([{ intent: 'attendance.clock_out', execution: 'none' }])
    expect(understandWorkText('秘密詞', now, rules).status).toBe('unknown')
    expect(understandWorkText('買水管花了800元', now, [
      { kind: 'synonym', intentId: 'expense.create', term: '花了', priority: 100, enabled: true },
    ]).actions).toHaveLength(1)
  })

  it('自訂代墊說法比一般購買詞更明確，仍不執行寫入', () => {
    const rules = [
      { kind: 'synonym' as const, intentId: 'expense.advance' as const,
        term: '我先出錢', priority: 0, enabled: true },
    ]
    const result = understandWorkText('我先出錢買水管', now, rules)
    expect(result.status).toBe('needs_clarification')
    expect(result.actions).toHaveLength(1)
    expect(result.actions[0]).toMatchObject({ intent: 'expense.advance', execution: 'none' })
    expect(result.actions[0].missing).toEqual(expect.arrayContaining(['amount', 'date', 'siteId']))
  })

  it('基本工作語句只辨識已定義意圖，仍保留欄位確認', () => {
    const examples = [
      ['上工', 'attendance.clock_in'],
      ['收班', 'attendance.clock_out'],
      ['查詢案件', 'site.query'],
      ['看報價', 'quote.query'],
      ['查詢待辦', 'todo.query'],
      ['加入待辦：檢查電箱', 'todo.create'],
    ] as const
    for (const [phrase, intent] of examples) {
      expect(understandWorkText(phrase, now).actions[0]?.intent).toBe(intent)
    }
    expect(understandWorkText('加入待辦：檢查電箱', now).actions[0].slots.task).toBe('檢查電箱')
    const advance = understandWorkText('今天買水管花800元，自己先付', now)
    expect(advance.actions[0]).toMatchObject({
      intent: 'expense.advance', execution: 'none',
      slots: { amount: 800, date: '2026-12-10', item: '水管' },
    })
    expect(advance.actions[0].missing).toContain('siteId')
    const receipt = understandWorkText('今天客人付錢800元', now)
    expect(receipt.actions[0]).toMatchObject({
      intent: 'receipt.create', execution: 'none',
      slots: { amount: 800, date: '2026-12-10' },
    })
    expect(understandWorkText('先付', now).status).toBe('unknown')
    expect(understandWorkText('不要上工', now).status).toBe('unknown')
    expect(understandWorkText('不要查案件', now).status).toBe('unknown')
  })

  it('新增台灣工作用語可辨識，仍只顯示判斷', () => {
    const examples = [
      ['開始出勤', 'attendance.clock_in'],
      ['結束工作', 'attendance.clock_out'],
      ['今天登記材料費800元', 'expense.create'],
      ['今天先用我的錢買水管800元', 'expense.advance'],
      ['昨天收到尾款1000元', 'receipt.create'],
      ['建立待辦：檢查電箱', 'todo.create'],
      ['我還有什麼待辦', 'todo.query'],
      ['查看工程資料', 'site.query'],
      ['查估價單', 'quote.query'],
    ] as const
    for (const [phrase, intent] of examples) {
      const result = understandWorkText(phrase, now)
      expect(result.actions[0]?.intent).toBe(intent)
      expect(result.actions.every(action => action.execution === 'none')).toBe(true)
    }
    expect(understandWorkText('建立待辦：檢查電箱', now).actions[0].slots.task).toBe('檢查電箱')
    expect(understandWorkText('昨天收到尾款1000元', now).actions[0].slots.amount).toBe(1000)
    expect(understandWorkText('昨天收到尾款1000元', now).actions[0].missing).toContain('siteId')
  })

  it('新增說法的否定句不轉成操作', () => {
    for (const phrase of ['不要結束工作', '還沒開始出勤', '沒有收到尾款', '不要查估價單']) {
      expect(understandWorkText(phrase, now).status).toBe('unknown')
    }
  })

  it('現場常用句不把詢問或否定當成打卡與記帳', () => {
    for (const phrase of ['不上班', '不買材料', '下班了嗎？', '客人匯款了嗎？', '查支出', '查看收款']) {
      expect(understandWorkText(phrase, now).status).toBe('unknown')
    }
    expect(understandWorkText('我還有什麼待辦？', now).actions[0]?.intent).toBe('todo.query')
    expect(understandWorkText('查報價內容？', now).actions[0]?.intent).toBe('quote.query')
  })

  it('擴充常見工程、收支和打卡說法，保留資料完整性檢查', () => {
    const examples = [
      ['打上班卡', 'attendance.clock_in'],
      ['今天收工了', 'attendance.clock_out'],
      ['今天材料費支出800元', 'expense.create'],
      ['今天材料錢我先出800元', 'expense.advance'],
      ['昨天客人匯款了1000元', 'receipt.create'],
      ['工地進度', 'site.query'],
      ['看估價單', 'quote.query'],
    ] as const
    for (const [phrase, intent] of examples) {
      const result = understandWorkText(phrase, now)
      expect(result.actions[0]?.intent).toBe(intent)
      expect(result.actions.every(action => action.execution === 'none')).toBe(true)
    }
    expect(understandWorkText('幫我記待辦：買管件', now).actions[0].slots.task).toBe('買管件')
    expect(understandWorkText('提醒我查報價', now).actions[0]).toMatchObject({
      intent: 'todo.create', slots: { task: '查報價' }, execution: 'none',
    })
    expect(understandWorkText('今天材料錢我先出800元', now).actions[0].missing).toContain('siteId')
  })

  it('打卡與支出寫在同一句時要求選擇，代墊仍優先於普通支出', () => {
    const mixed = understandWorkText('下班後買材料', now)
    expect(mixed.status).toBe('needs_clarification')
    expect(mixed.actions.map(action => action.intent)).toEqual(['attendance.clock_out', 'expense.create'])
    expect(mixed.actions.every(action => action.ambiguities.includes('多種操作相近，請選擇'))).toBe(true)
    const advance = understandWorkText('今天買水管花了800元，我先墊的', now)
    expect(advance.actions.map(action => action.intent)).toEqual(['expense.advance'])
  })

  it('較口語的現場說法仍對應既有九類操作', () => {
    const examples = [
      ['今天我先掏腰包買水管800元', 'expense.advance'],
      ['昨天尾款進來了1000元', 'receipt.create'],
      ['今天登記停車費100元', 'expense.create'],
      ['進場開工', 'attendance.clock_in'],
      ['今天的工做完了', 'attendance.clock_out'],
      ['待辦清單給我', 'todo.query'],
      ['工地現在做到哪', 'site.query'],
      ['這案報多少', 'quote.query'],
    ] as const
    for (const [phrase, intent] of examples) {
      const result = understandWorkText(phrase, now)
      expect(result.actions[0]?.intent).toBe(intent)
      expect(result.actions.every(action => action.execution === 'none')).toBe(true)
    }
    expect(understandWorkText('幫我加待辦：買管件', now).actions[0])
      .toMatchObject({ intent: 'todo.create', slots: { task: '買管件' } })
  })

  it('未授權修改與無關的「做完了」保持未知', () => {
    for (const phrase of ['水管做完了', '修改報價單', '我要刪除估價單', '更新工程進度']) {
      expect(understandWorkText(phrase, now).status).toBe('unknown')
    }
    expect(understandWorkText('做完了', now).actions[0]?.intent).toBe('attendance.clock_out')
  })

  it('全部內建詞無重複，單獨輸入皆對應其授權操作', () => {
    const rows = listBuiltInTerms().flatMap(rule => rule.terms.map(term => ({
      term, intent: rule.intent,
    })))
    const keys = rows.map(row => normalizeWorkText(row.term).replace(/\s+/g, ''))
    expect(new Set(keys).size).toBe(rows.length)
    expect(rows.length).toBeGreaterThanOrEqual(290)
    for (const { term, intent } of rows) {
      const result = understandWorkText(term, now)
      expect(result.actions[0]?.intent, term).toBe(intent)
      expect(result.actions.every(action => action.execution === 'none'), term).toBe(true)
    }
  })

  it('否定、詢問、未來計畫與未授權修改不冒充已完成操作', () => {
    const negatives = [
      '還沒有上班', '不想記支出', '上班了嗎？', '客人匯錢了嗎？',
      '查已收款項', '新增報價單', '取消工程進度', '水管做完了',
      '明天買水管', '後天上班', '幫我買電線', '請幫我買材料',
    ]
    for (const phrase of negatives) {
      expect(understandWorkText(phrase, now).status, phrase).toBe('unknown')
    }
    expect(understandWorkText('明天提醒我買材料', now).actions[0])
      .toMatchObject({ intent: 'todo.create', slots: { task: '買材料' }, execution: 'none' })
  })

  it('所有內建寫入詞加上否定或提問時均不被當成操作', () => {
    const writeIntents = new Set([
      'attendance.clock_in', 'attendance.clock_out', 'expense.create',
      'expense.advance', 'receipt.create', 'todo.create',
    ])
    for (const rule of listBuiltInTerms().filter(row => writeIntents.has(row.intent))) {
      for (const term of rule.terms) {
        expect(understandWorkText('不要' + term, now).actions, '不要' + term).toHaveLength(0)
        expect(understandWorkText(term + '嗎？', now).actions, term + '嗎？').toHaveLength(0)
      }
    }
  })

  it('重疊長短詞只計一次，代墊仍優先於一般購買', () => {
    const receipt = understandWorkText('收到工程尾款', now)
    expect(receipt.actions[0]?.matchedRules).toEqual(['收到工程尾款'])
    const expense = understandWorkText('購買', now)
    expect(expense.actions[0]?.matchedRules).toEqual(['購買'])
    const advance = understandWorkText('今天我先刷卡代墊買水管800元', now)
    expect(advance.actions.map(action => action.intent)).toEqual(['expense.advance'])
  })

  it('購買口語句擷取品項與省略元的價格，仍等待案件確認', () => {
    const examples = [
      ['今天買了水管花了800', '水管', 800, 'expense.create'],
      ['今天買電線 350', '電線', 350, 'expense.create'],
      ['昨天買三通 120', '三通', 120, 'expense.create'],
      ['今天錦州街買水管八百，我先墊', '水管', 800, 'expense.advance'],
      ['買電線350我先墊', '電線', 350, 'expense.advance'],
    ] as const
    for (const [phrase, item, amount, intent] of examples) {
      const result = understandWorkText(phrase, now)
      expect(result.actions[0], phrase).toMatchObject({
        intent, execution: 'none', slots: { item, amount },
      })
      expect(result.actions[0].missing, phrase).toContain('siteId')
    }
    expect(understandWorkText('今天買了水管花了800', now).actions[0].slots.date).toBe('2026-12-10')
  })

  it('購買品項、數量、單位與價格分開擷取', () => {
    const examples = [
      ['今天買了水管2支800元', '水管', 2, '支', 800],
      ['買了電線兩捲350塊', '電線', 2, '捲', 350],
      ['買三通 1包 120', '三通', 1, '包', 120],
      ['買了水管 2 支 800 元', '水管', 2, '支', 800],
      ['買了18P電箱1個13000元', '18P電箱', 1, '個', 13000],
    ] as const
    for (const [phrase, item, quantity, unit, amount] of examples) {
      const result = understandWorkText(phrase, now)
      expect(result.actions[0], phrase).toMatchObject({
        intent: 'expense.create', execution: 'none',
        slots: { item, quantity, unit, amount },
      })
      expect(result.actions[0].missing, phrase).toContain('siteId')
    }
    const specification = understandWorkText('買電箱18P13000元', now).actions[0]
    expect(specification.slots).toMatchObject({ item: '電箱18P', amount: 13000 })
    expect(specification.slots.quantity).toBeUndefined()
  })

  it('數量、多個價格及無法確認的價格不自行猜測', () => {
    for (const phrase of ['買水管2支', '買元件2', '買電線350、水管200', '買水管200，買電線300']) {
      const action = understandWorkText(phrase, now).actions[0]
      expect(action?.slots.amount, phrase).toBeUndefined()
      expect(action?.missing, phrase).toContain('amount')
    }
    expect(understandWorkText('買電線350元和水管200元', now).actions[0].ambiguities)
      .toContain('金額有多個或格式不明')
  })

  it('限制輸入並保留未知狀態', () => {
    expect(understandWorkText('a'.repeat(501), now)).toMatchObject({ status: 'unknown', actions: [] })
    expect(understandWorkText('明天會下雨嗎', now)).toMatchObject({ status: 'unknown', actions: [] })
  })

  it('解析明示的西元、民國日期與時間，拒絕無效或缺年份輸入', () => {
    expect(extractDate('2026/12/10', now)).toBe('2026-12-10')
    expect(extractDate('民國115年12月10日', now)).toBe('2026-12-10')
    expect(extractDate('2026-02-30', now)).toBeUndefined()
    expect(extractDate('12/10', now)).toBeUndefined()
    expect(extractDate('今天和明天', now)).toBeUndefined()
    expect(extractTime('下午三點半')).toBe('15:30')
    expect(extractTime('下午三點五分')).toBe('15:05')
    expect(extractTime('下午三點五十五分')).toBe('15:55')
    expect(extractTime('下午三點五十幾分')).toBeUndefined()
    expect(extractTime('下午三點六十分')).toBeUndefined()
    expect(extractTime('09:05:30')).toBeUndefined()
    expect(understandWorkText('下午三點五十幾分下班', now).actions[0].ambiguities)
      .toContain('時間有多個或格式不明')
    expect(understandWorkText('25:00下班', now).status).toBe('needs_clarification')
    expect(extractTime('09:05')).toBe('09:05')
    expect(extractTime('晚上12點')).toBeUndefined()
    expect(extractTime('3點')).toBeUndefined()
  })

  it('否定收款、負數金額與順便多操作保持保守', () => {
    expect(understandWorkText('我沒有收到錢1000元', now).status).toBe('unknown')
    expect(extractAmount('-800元').ambiguous).toBe(true)
    expect(understandWorkText('上班順便查報價', now).actions.map(a => a.intent))
      .toEqual(['attendance.clock_in', 'quote.query'])
  })

  it('僅將明示日期解析為台灣日期', () => {
    expect(understandWorkText('昨天收到錢1000元', now).actions[0].slots.date).toBe('2026-12-09')
    expect(understandWorkText('收款1000元', now).actions[0].missing).toContain('date')
  })
})

describe('施工照片與地點意圖', () => {
  it('辨識照片上傳，保留案件與照片確認', () => {
    const result = understandWorkText('幫我上傳施工照片', new Date('2026-12-12T02:00:00Z'))
    expect(result.actions[0]?.intent).toBe('photo.upload')
    expect(result.actions[0]?.missing).toContain('photos')
    expect(result.actions[0]?.execution).toBe('none')
  })
  it('地點只辨識操作，不捏造 GPS', () => {
    const result = understandWorkText('紀錄施工地點', new Date('2026-12-12T02:00:00Z'))
    expect(result.actions[0]?.intent).toBe('location.record')
    expect(result.actions[0]?.missing).toContain('location')
    expect(result.actions[0]?.execution).toBe('none')
    expect(understandWorkText('不要上傳施工照片', new Date()).actions).toHaveLength(0)
  })
})
