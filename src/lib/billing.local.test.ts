import { describe, expect, it } from 'vitest'
import { billingRemainingAgainstContract } from '@/domain/billing'
import { localDb } from './localDb'

function boss() {
  const u = localDb.getUsers().find((x) => x.role === 'boss')
  if (!u) throw new Error('no boss')
  return u
}

describe('localDb 請款 FIN-003', () => {
  it('同一節點不可重複正式請款；合計不可超合約', () => {
    const b = boss()
    const repair = localDb.getRepairCases()[0]
    const quote = localDb.createQuotation({
      createdBy: b.id,
      title: `請款測試-${Date.now()}`,
      repairCaseId: repair.id,
      taxMode: 'zero',
      customerName: '請款客戶',
    })
    localDb.addQuotationItem({
      quotationId: quote.id,
      kind: 'labor',
      description: '工資',
      qty: 1,
      unitPrice: 10000,
    })
    localDb.exportQuotationVersion({ id: b.id, role: b.role }, quote.id)
    localDb.setQuoteWorkflowStatus(
      { id: b.id, role: b.role },
      quote.id,
      'accepted',
    )

    const m1 = localDb.createBillingMilestone(
      { id: b.id, role: b.role },
      {
        quotationId: quote.id,
        code: 'DEP',
        title: '訂金',
        plannedAmount: 3000,
      },
    )
    const m2 = localDb.createBillingMilestone(
      { id: b.id, role: b.role },
      {
        quotationId: quote.id,
        code: 'FINAL',
        title: '尾款',
        plannedAmount: 8000,
      },
    )

    const d1 = localDb.createBillingDocument(
      { id: b.id, role: b.role },
      { quotationId: quote.id, milestoneId: m1.id },
    )
    localDb.issueBillingDocument({ id: b.id, role: b.role }, d1.id)

    expect(() =>
      localDb.createBillingDocument(
        { id: b.id, role: b.role },
        { quotationId: quote.id, milestoneId: m1.id },
      ),
    ).toThrow(/不得重複開立/)

    const d2 = localDb.createBillingDocument(
      { id: b.id, role: b.role },
      { quotationId: quote.id, milestoneId: m2.id },
    )
    expect(() =>
      localDb.issueBillingDocument({ id: b.id, role: b.role }, d2.id),
    ).toThrow(/不可超過有效合約/)

    const rem = billingRemainingAgainstContract({
      quotes: [localDb.getQuotation(quote.id)!],
      changeOrders: localDb.listChangeOrders(quote.id),
      billingDocuments: localDb.listBillingDocuments(quote.id),
    })
    expect(rem.contract).toBe(10000)
    expect(rem.billed).toBe(3000)
    expect(rem.remaining).toBe(7000)
  })

  it('Member 不可管理請款', () => {
    const b = boss()
    const m = localDb.getUsers().find((u) => u.role === 'employee')
    if (!m) throw new Error('no member')
    const repair = localDb.getRepairCases()[0]
    const quote = localDb.createQuotation({
      createdBy: b.id,
      title: `Member請款-${Date.now()}`,
      repairCaseId: repair.id,
      taxMode: 'zero',
    })
    localDb.addQuotationItem({
      quotationId: quote.id,
      kind: 'other',
      description: '項',
      qty: 1,
      unitPrice: 1000,
    })
    localDb.exportQuotationVersion({ id: b.id, role: b.role }, quote.id)
    localDb.setQuoteWorkflowStatus(
      { id: b.id, role: b.role },
      quote.id,
      'accepted',
    )
    expect(() =>
      localDb.createBillingMilestone(
        { id: m.id, role: m.role },
        {
          quotationId: quote.id,
          code: 'X',
          title: 'X',
          plannedAmount: 100,
        },
      ),
    ).toThrow(/無權管理請款/)
  })
})

 describe('請款生命週期', () => {
  it('僅刪除草稿，正式文件作廢後保留快照及取消節點', () => {
    const b = boss(), actor = { id: b.id, role: b.role }
    const quote = localDb.createQuotation({createdBy:b.id,title:'生命週期測試',repairCaseId:localDb.getRepairCases()[0].id,taxMode:'zero'})
    localDb.addQuotationItem({quotationId:quote.id,kind:'labor',description:'工資',qty:1,unitPrice:10000})
    localDb.exportQuotationVersion(actor,quote.id)
    localDb.setQuoteWorkflowStatus(actor,quote.id,'accepted')
    const m = localDb.createBillingMilestone(actor,{quotationId:quote.id,code:'LIFE',title:'訂金',plannedAmount:1000})
    const action = {quotationId:quote.id,id:m.id}
    localDb.manageBillingRecord(actor,{...action,action:'edit_milestone',title:'新訂金',amount:2000})
    const d = localDb.createBillingDocument(actor,{quotationId:quote.id,milestoneId:m.id})
    expect(()=>localDb.manageBillingRecord(actor,{...action,action:'cancel_milestone'})).toThrow()
    localDb.manageBillingRecord(actor,{quotationId:quote.id,id:d.id,action:'delete_draft'})
    expect(localDb.listBillingDocuments(quote.id)).toHaveLength(0)
    const d2 = localDb.createBillingDocument(actor,{quotationId:quote.id,milestoneId:m.id})
    const issued = localDb.issueBillingDocument(actor,d2.id)
    expect(()=>localDb.manageBillingRecord(actor,{quotationId:quote.id,id:d2.id,action:'delete_draft'})).toThrow()
    localDb.manageBillingRecord(actor,{quotationId:quote.id,id:d2.id,action:'void_document'})
    expect(localDb.listBillingDocuments(quote.id)[0]).toMatchObject({...issued,status:'void',updatedAt:expect.any(String)})
    localDb.manageBillingRecord(actor,{...action,action:'cancel_milestone'})
    expect(localDb.listBillingMilestones(quote.id)[0].status).toBe('cancelled')
  })
})
