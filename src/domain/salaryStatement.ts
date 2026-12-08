import type { SalaryEntry, SalaryPayment } from './types'

export interface SalaryStatement {
  id: string
  organization_id: string
  employee_id: string
  employee_name: string
  period_year: number
  period_month: number
  version: number
  status: 'confirmed' | 'released'
  confirmed_at: string
  released_at: string | null
  site_purged_at?: string | null
  entries: Pick<SalaryEntry, 'id' | 'entryDate' | 'category' | 'title' | 'amount' | 'status' | 'note' | 'source' | 'attendanceDate' | 'dayFraction'>[]
  payments: Pick<SalaryPayment, 'id' | 'paidOn' | 'settlementYear' | 'settlementMonth' | 'amount' | 'note'>[]
}

export function salaryStatementExportInput(statement: SalaryStatement) {
  return {
    employeeName: statement.employee_name,
    year: statement.period_year,
    month: statement.period_month,
    setting: null,
    statementLabel: `薪資單 V${statement.version}（${statement.status === 'released' ? '已發放' : '已確認，未發放'}；付款截至確認時${statement.site_purged_at ? '；已移除工地明細' : ''}）`,
    entries: statement.entries,
    payments: statement.payments,
  }
}
