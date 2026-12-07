import { defaultSettlementPeriod } from './salary'

/** One derived reminder per month; no notices or payroll writes. Taipei time. */
export function salarySettlementReminder(now: Date, isManager: boolean) {
  if (!isManager) return null
  const day = Number(new Intl.DateTimeFormat('en-US', {timeZone:'Asia/Taipei',day:'numeric'}).format(now))
  if (day !== 5) return null
  const {year,month} = defaultSettlementPeriod(now)
  return {year,month,key:`salary-settlement-${year}-${month}`}
}
