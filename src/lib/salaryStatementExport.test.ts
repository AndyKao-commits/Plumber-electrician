import { describe,it,expect,vi } from 'vitest'
import JSZip from 'jszip'
import type { SalaryStatement } from '@/domain/salaryStatement'
import { salaryStatementExportInput } from '@/domain/salaryStatement'
import { salarySettlementReminder } from '@/domain/salarySettlementReminder'
import { buildReleasedSalaryZip,buildSalarySlipCsv,buildSalarySlipPdfBlob } from './salarySlipExport'

vi.mock('@/lib/pdfHtml',async importOriginal=>{
  const actual = await importOriginal<typeof import('@/lib/pdfHtml')>()
  return {...actual,htmlPagesToPdfBlob:async (pages:string[])=>{
    if(!pages.every(p=>p.includes('<div class="pdf-sheet">'))) throw new Error('PDF wrapper missing')
    return new Blob(pages,{type:'application/pdf'})
  }}
})

const statement: SalaryStatement = {
  id:'s1',organization_id:'org1',employee_id:'e1',employee_name:'測試師傅',
  period_year:2026,period_month:11,version:2,status:'released',
  confirmed_at:'2026-12-05T00:00:00Z',released_at:'2026-12-05T01:00:00Z',
  entries:[{id:'e',entryDate:'2026-11-01',category:'base',title:'日薪',amount:3500,status:'confirmed',source:'attendance_daily',dayFraction:1}],
  payments:[{id:'p',paidOn:'2026-12-05',settlementYear:2026,settlementMonth:11,amount:1000}]
}
describe('released salary export',()=>{
  it('uses frozen entries and labels version and payment cutoff',()=>{
    const csv=buildSalarySlipCsv(salaryStatementExportInput(statement))
    expect(csv).toContain('薪資單 V2（已發放；付款截至確認時）')
    expect(csv).toContain('應領,3500,實領,1000,尚未支付,2500')
  })
  it('rejects unreleased or empty batches',async()=>{
    await expect(buildReleasedSalaryZip([{...statement,status:'confirmed'}],'csv')).rejects.toThrow('僅可批次下載已發放版本')
    await expect(buildReleasedSalaryZip([],'csv')).rejects.toThrow('沒有已發放薪資單')
  })
  it('creates real ZIP with separate versioned CSV entries',async()=>{
    const blob=await buildReleasedSalaryZip([statement,{...statement,id:'s2',employee_id:'e2',version:3}],'csv')
    const zip=await JSZip.loadAsync(await blob.arrayBuffer())
    const names=Object.keys(zip.files)
    expect(names).toHaveLength(2)
    expect(names[0]).toContain('V2.csv')
    expect(names[1]).toContain('V3.csv')
    expect(await zip.files[names[0]].async('string')).toContain('應領,3500')
  })
  it('provides the required PDF sheet wrapper and frozen amounts to renderer',async()=>{
    const blob=await buildSalarySlipPdfBlob(salaryStatementExportInput(statement))
    const html=await blob.text()
    expect(html).toContain('NT$3,500')
    expect(html).toContain('薪資單 V2')
  })
})
describe('monthly settlement reminder',()=>{
  it('uses Taipei fifth day and previous month across new year',()=>{
    expect(salarySettlementReminder(new Date('2026-01-04T16:00:00Z'),true)).toEqual({year:2025,month:12,key:'salary-settlement-2025-12'})
    expect(salarySettlementReminder(new Date('2026-01-04T15:59:59Z'),true)).toBeNull()
    expect(salarySettlementReminder(new Date('2026-01-05T16:00:00Z'),true)).toBeNull()
    expect(salarySettlementReminder(new Date('2026-01-05T00:00:00Z'),false)).toBeNull()
  })
})
