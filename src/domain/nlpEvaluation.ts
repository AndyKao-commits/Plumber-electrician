import { normalizeWorkText, understandWorkText, type IntentId, type ManagedSemanticRule, type SemanticStatus } from './nlpEngine'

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

/**
 * Enable one reviewed rule at a time. Other pending examples may still fail
 * because their own rules are disabled; they must not block this rule.
 * Previously passing verified examples must continue to pass.
 */
export function checkRuleActivation(
  cases: readonly TrainingCase[],
  rules: readonly ManagedSemanticRule[],
  candidateIndex: number,
): 'pass' | 'missing_sample' | 'sample_failed' | 'regression' {
  const candidate = rules[candidateIndex]
  if (!candidate || candidate.enabled) return 'missing_sample'
  const term = normalizeWorkText(candidate.term)
  if (term.length < 2 || term.length > 80) return 'missing_sample'
  const relevant = cases.filter(item => item.verified && (
    candidate.kind === 'example'
      ? normalizeWorkText(item.redactedText) === term
      : normalizeWorkText(item.redactedText).includes(term)
  ))
  if (!relevant.some(item => item.expectedIntent === candidate.intentId)) return 'missing_sample'

  const before = evaluateTrainingCases(cases, rules)
  const proposed = rules.map((rule, index) =>
    index === candidateIndex ? { ...rule, enabled: true } : rule)
  const after = evaluateTrainingCases(cases, proposed)
  const beforePassed = new Set(before.verdicts.filter(verdict => verdict.passed).map(verdict => verdict.id))
  if (after.verdicts.some(verdict =>
    beforePassed.has(verdict.id) && cases.some(item => item.id === verdict.id && item.verified) && !verdict.passed
  )) return 'regression'
  const afterPassed = new Set(after.verdicts.filter(verdict => verdict.passed).map(verdict => verdict.id))
  if (relevant.some(item => !afterPassed.has(item.id))) return 'sample_failed'
  return 'pass'
}
