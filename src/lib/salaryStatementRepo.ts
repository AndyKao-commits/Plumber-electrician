import { supabase } from '@/lib/supabase'
import type { SalaryStatement } from '@/domain/salaryStatement'
import type { AppUser } from '@/domain/types'
import { isBossLike } from '@/domain/roleGroups'

function client() {
  if (!supabase) throw new Error('尚未設定正式資料庫')
  return supabase
}
export const salaryStatementRepo = {
  async list(actor: AppUser, year: number, month: number, employeeId: string, releasedOnly: boolean): Promise<SalaryStatement[]> {
    if (!isBossLike(actor) && actor.id !== employeeId) throw new Error('只能查看自己的薪資單')
    const rows: SalaryStatement[] = []
    for (let offset = 0; ; offset += 100) {
      let query = client().from('salary_statements').select('*').eq('organization_id', actor.organizationId).eq('employee_id', employeeId).eq('period_year', year).eq('period_month', month).order('version', {ascending:false}).range(offset,offset+99)
      if (releasedOnly || !isBossLike(actor)) query = query.eq('status','released')
      const {data,error} = await query
      if (error) throw new Error('無法載入正式薪資單：'+error.message)
      rows.push(...(data as SalaryStatement[]))
      if (data.length < 100) return rows
    }
  },
  async confirm(actor: AppUser, employeeId: string, year: number, month: number): Promise<SalaryStatement> {
    if (!isBossLike(actor)) throw new Error('僅管理員可確認薪資單')
    const {data,error} = await client().rpc('confirm_salary_statement',{p_employee:employeeId,p_year:year,p_month:month})
    if (error) throw new Error(error.message)
    return data as SalaryStatement
  },
  async release(actor: AppUser, id: string): Promise<SalaryStatement> {
    if (!isBossLike(actor)) throw new Error('僅管理員可發放薪資單')
    const {data,error} = await client().rpc('release_salary_statement',{p_id:id})
    if (error) throw new Error(error.message)
    return data as SalaryStatement
  },
}
