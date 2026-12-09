/** Active field expense review settings. Employee advances are always manually settled. */
import { roundMoney } from './money'

const DEFAULT_EXPENSE_REVIEW_THRESHOLD_NTD = 3000

export type OrgSpendSettings = {
  organizationId: string
  reportReviewThresholdNtd: number
  updatedAt: string
  updatedBy?: string | null
}

export function defaultOrgSpendSettings(organizationId = 'org-demo'): OrgSpendSettings {
  return {
    organizationId,
    reportReviewThresholdNtd: DEFAULT_EXPENSE_REVIEW_THRESHOLD_NTD,
    updatedAt: new Date().toISOString(),
    updatedBy: null,
  }
}

export function assertSpendSettingsInput(input: {
  reportReviewThresholdNtd: number
}): Omit<OrgSpendSettings, 'organizationId' | 'updatedAt' | 'updatedBy'> {
  const report = roundMoney(Number(input.reportReviewThresholdNtd))
  if (!Number.isFinite(report) || report < 0) throw new Error('支出審核門檻須為有效非負金額')
  return { reportReviewThresholdNtd: report }
}

export function requiresBossReview(amount: number, thresholdNtd: number): boolean {
  return roundMoney(amount) >= roundMoney(thresholdNtd)
}
