import { describe, expect, it } from 'vitest'
import { normalizeWorkText, understandWorkText } from './nlpEngine'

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

  it('限制輸入並保留未知狀態', () => {
    expect(understandWorkText('a'.repeat(501), now)).toMatchObject({ status: 'unknown', actions: [] })
    expect(understandWorkText('明天會下雨嗎', now)).toMatchObject({ status: 'unknown', actions: [] })
  })

  it('僅將明示日期解析為台灣日期', () => {
    expect(understandWorkText('昨天收到錢1000元', now).actions[0].slots.date).toBe('2026-12-09')
    expect(understandWorkText('收款1000元', now).actions[0].missing).toContain('date')
  })
})
