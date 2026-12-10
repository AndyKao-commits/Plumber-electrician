import { understandWorkText, type IntentId, type ManagedSemanticRule, type SemanticStatus } from './nlpEngine'

export type ExpectedSlots = Partial<Record<'amount' | 'date' | 'time' | 'siteHint' | 'item' | 'task', string | number>>
export interface TrainingCase {
  id: string
  redactedText: string
  expectedIntent: IntentId | null
  expectedStatus: SemanticStatus
  expectedSlots: ExpectedSlots
  referenceAt: string
  verified: boolean
}
export interface CaseVerdict {
  id: string
  passed: boolean
  actualIntent: IntentId | null
  actualStatus: SemanticStatus
  differences: string[]
}
export interface TrainingEvaluation {
  total: number
  passed: number
  verifiedTotal: number
  verifiedPassed: number
  verdicts: CaseVerdict[]
}

/** Fixed reference time makes relative-date cases reproducible across days. */
export function evaluateTrainingCases(
  cases: readonly TrainingCase[],
  rules: readonly ManagedSemanticRule[],
): TrainingEvaluation {
  const verdicts = cases.map(testCase => {
    const date = new Date(testCase.referenceAt)
    if (!Number.isFinite(date.getTime())) {
      return { id: testCase.id, passed: false, actualIntent: null, actualStatus: 'unknown' as const, differences: ['參考時間無效'] }
    }
    const result = understandWorkText(testCase.redactedText, date, rules)
    const action = result.actions.length === 1 ? result.actions[0] : null
    const differences: string[] = []
    if (result.status !== testCase.expectedStatus) differences.push('狀態')
    if ((action?.intent ?? null) !== testCase.expectedIntent) differences.push('意圖')
    if (result.actions.length > 1) differences.push('多個候選操作')
    for (const [key, value] of Object.entries(testCase.expectedSlots)) {
      if (!action || action.slots[key as keyof ExpectedSlots] !== value) differences.push(key)
    }
    return {
      id: testCase.id, passed: differences.length === 0,
      actualIntent: action?.intent ?? null, actualStatus: result.status, differences,
    }
  })
  const verifiedIds = new Set(cases.filter(item => item.verified).map(item => item.id))
  return {
    total: cases.length, passed: verdicts.filter(v => v.passed).length,
    verifiedTotal: verifiedIds.size,
    verifiedPassed: verdicts.filter(v => v.passed && verifiedIds.has(v.id)).length,
    verdicts,
  }
}
