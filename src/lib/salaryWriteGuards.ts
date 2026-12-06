// Only a conflict on the actual daily-wage uniqueness boundary is benign.
type DbError = { code?: string; message?: string }
export function isDailyWageConflict(error: DbError): boolean {
  return error.code === '23505' && /\bsalary_entries_daily_wage_uidx\b/.test(error.message ?? '')
}

export function isLegacySalaryColumnError(error: DbError): boolean {
  return (error.code === '42703' || error.code === 'PGRST204') &&
    /\b(source|attendance_date|day_fraction)\b/.test(error.message ?? '')
}

export class DailyWageAlreadyExistsError extends Error {
  constructor() {
    super('此日期已有出勤日薪')
    this.name = 'DailyWageAlreadyExistsError'
  }
}

export async function createMissingDailyWages<T>(drafts: readonly T[], write: (draft: T) => Promise<void>): Promise<number> {
  let created = 0
  for (const draft of drafts) {
    try {
      await write(draft)
      created += 1
    } catch (error) {
      if (!(error instanceof DailyWageAlreadyExistsError)) throw error
    }
  }
  return created
}
