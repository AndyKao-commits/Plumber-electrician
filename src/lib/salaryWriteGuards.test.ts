import { describe, expect, it, vi } from 'vitest'
import { createMissingDailyWages, DailyWageAlreadyExistsError, isDailyWageConflict, isLegacySalaryColumnError } from './salaryWriteGuards'

describe('daily wage write safety', () => {
  it('accepts only the named unique index conflict', () => {
    expect(isDailyWageConflict({ code: '23505', message: 'duplicate key violates unique constraint "salary_entries_daily_wage_uidx"' })).toBe(true)
    expect(isDailyWageConflict({ code: '23505', message: 'salary_entries_pkey' })).toBe(false)
    expect(isDailyWageConflict({ code: '42501', message: 'salary_entries_daily_wage_uidx' })).toBe(false)
  })
  it('continues remaining dates and counts only new records after a competing insert', async () => {
    const write = vi.fn(async (day: number) => {
      if (day === 1) throw new DailyWageAlreadyExistsError()
    })
    expect(await createMissingDailyWages([1, 2, 3], write)).toBe(2)
    expect(write.mock.calls).toEqual([[1], [2], [3]])
  })
  it('concurrent batches cannot count a duplicate as new', async () => {
    const stored = new Set<number>()
    const write = async (day: number) => {
      if (stored.has(day)) throw new DailyWageAlreadyExistsError()
      stored.add(day)
    }
    const counts = await Promise.all([createMissingDailyWages([1, 2], write), createMissingDailyWages([1, 2], write)])
    expect(counts.reduce((a, b) => a + b, 0)).toBe(2)
    expect(stored.size).toBe(2)
  })
  it('propagates unrelated errors without retrying or processing later dates', async () => {
    const error = new Error('network unavailable')
    const write = vi.fn(async () => { throw error })
    await expect(createMissingDailyWages([1, 2], write)).rejects.toBe(error)
    expect(write).toHaveBeenCalledTimes(1)
  })
  it('only recognizes definite missing legacy columns, not ambiguous insert failures', () => {
    expect(isLegacySalaryColumnError({ code: 'PGRST204', message: "Could not find the 'attendance_date' column" })).toBe(true)
    expect(isLegacySalaryColumnError({ code: '42703', message: 'column source does not exist' })).toBe(true)
    expect(isLegacySalaryColumnError({ code: '23505', message: 'source column' })).toBe(false)
    expect(isLegacySalaryColumnError({ code: '42703', message: 'column amount does not exist' })).toBe(false)
    expect(isLegacySalaryColumnError({ message: 'network error on source column' })).toBe(false)
  })
})
