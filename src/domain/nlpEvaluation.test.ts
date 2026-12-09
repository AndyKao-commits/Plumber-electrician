import { describe, expect, it } from 'vitest'
import { evaluateTrainingCases, type TrainingCase } from './nlpEvaluation'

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
