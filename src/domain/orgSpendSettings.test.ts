import { describe, expect, it } from 'vitest'
import { assertSpendSettingsInput, defaultOrgSpendSettings, requiresBossReview } from './orgSpendSettings'

describe('field expense review settings', () => {
  it('retains only the active expense review threshold', () => {
    expect(defaultOrgSpendSettings().reportReviewThresholdNtd).toBe(3000)
    expect(assertSpendSettingsInput({reportReviewThresholdNtd:2500})).toEqual({reportReviewThresholdNtd:2500})
    for (const amount of [-1, NaN, Infinity]) expect(() => assertSpendSettingsInput({reportReviewThresholdNtd:amount})).toThrow()
  })
  it('uses the existing threshold for ordinary non-advance expenses', () => {
    expect(requiresBossReview(3000,3000)).toBe(true)
    expect(requiresBossReview(2999,3000)).toBe(false)
  })
})
