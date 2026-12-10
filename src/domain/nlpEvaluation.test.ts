import { describe, expect, it } from 'vitest'
import { checkRuleActivation, evaluateTrainingCases, type TrainingCase } from './nlpEvaluation'

const base = {
  expectedSlots: {}, referenceAt: '2026-12-09T17:30:00Z', verified: true,
} as const

describe('語意培訓回歸', () => {
  it('用固定台灣時間核對意圖、狀態和已標註欄位', () => {
    const cases: TrainingCase[] = [
      { ...base, id: '1', redactedText: '今天錦州街買水管花了八百塊，我先墊的', expectedIntent: 'expense.advance',
        expectedStatus: 'needs_clarification', expectedSlots: { amount: 800, date: '2026-12-10', siteHint: '錦州街', item: '水管' } },
      { ...base, id: '2', redactedText: '不要下班', expectedIntent: null, expectedStatus: 'unknown' },
      { ...base, id: '3', redactedText: '開工', expectedIntent: 'attendance.clock_out', expectedStatus: 'recognized', verified: false },
    ]
    const result = evaluateTrainingCases(cases, [])
    expect(result).toMatchObject({ total: 3, passed: 2, verifiedTotal: 2, verifiedPassed: 2 })
    expect(result.verdicts[2].differences).toContain('意圖')
  })

  it('時間無效或多意圖不能算通過', () => {
    const cases: TrainingCase[] = [
      { ...base, id: 'bad', referenceAt: 'invalid', redactedText: '開工', expectedIntent: 'attendance.clock_in', expectedStatus: 'recognized' },
      { ...base, id: 'multi', redactedText: '開工然後查報價', expectedIntent: 'attendance.clock_in', expectedStatus: 'recognized' },
    ]
    expect(evaluateTrainingCases(cases, []).passed).toBe(0)
  })
})

describe('逐筆啟用語意規則', () => {
  const pendingRules = [
    { kind: 'synonym' as const, intentId: 'attendance.clock_in' as const, term: '出勤開始', priority: 0, enabled: false },
    { kind: 'synonym' as const, intentId: 'attendance.clock_out' as const, term: '出勤結束', priority: 0, enabled: false },
  ]
  const reviewedCases: TrainingCase[] = [
    { ...base, id: 'in', redactedText: '出勤開始', expectedIntent: 'attendance.clock_in', expectedStatus: 'recognized' },
    { ...base, id: 'out', redactedText: '出勤結束', expectedIntent: 'attendance.clock_out', expectedStatus: 'recognized' },
  ]

  it('其他已確認但尚未啟用的例句不阻擋這條規則', () => {
    expect(checkRuleActivation(reviewedCases, pendingRules, 0)).toBe('pass')
    expect(checkRuleActivation(reviewedCases, pendingRules, 1)).toBe('pass')
  })

  it('沒有自己的已確認例句或例句判斷不符時不能啟用', () => {
    expect(checkRuleActivation(reviewedCases.map(item => ({ ...item, verified: false })), pendingRules, 0))
      .toBe('missing_sample')
    expect(checkRuleActivation([{ ...reviewedCases[0]!, expectedStatus: 'needs_clarification' }], pendingRules, 0))
      .toBe('sample_failed')
  })

  it('不能讓原本通過的例句變成衝突判斷', () => {
    const cases: TrainingCase[] = [
      { ...base, id: 'existing', redactedText: '收工', expectedIntent: 'attendance.clock_out', expectedStatus: 'recognized' },
      { ...base, id: 'new', redactedText: '收工', expectedIntent: 'attendance.clock_in', expectedStatus: 'recognized' },
    ]
    const conflictingRule = [{ ...pendingRules[0], term: '收工', priority: 100 }]
    expect(checkRuleActivation(cases, conflictingRule, 0)).toBe('regression')
  })
})
