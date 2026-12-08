import { describe, expect, it } from 'vitest'
import {
  FEATURE_FLAGS, MORE_MENU,
  assertQuoteAssociation,
  assertQuoteDraftEditable,
  calcQuoteItemAmount,
  calcQuoteTax,
  sumQuoteItems,
} from './rules'

describe('REV-03 / REV-01 quotes', () => {
  it('requires tax mode math', () => {
    const exclusive = calcQuoteTax({
      amountBeforeTax: 10000,
      taxMode: 'exclusive',
    })
    expect(exclusive.taxAmount).toBe(500)
    expect(exclusive.amountAfterTax).toBe(10500)
  })

  it('requires a project association', () => {
    expect(() => assertQuoteAssociation({})).toThrow(/工程案件/)
    expect(() =>
      assertQuoteAssociation({ projectId: 'a', repairCaseId: 'b' }),
    ).toThrow(/工程案件/)
    expect(() => assertQuoteAssociation({ projectId: 'a' })).not.toThrow()
  })
})

describe('FIN-02 quote line items', () => {
  it('computes line amount from qty × unitPrice', () => {
    expect(calcQuoteItemAmount({ qty: 3, unitPrice: 250 })).toBe(750)
  })

  it('sums material and labor once without double-counting', () => {
    const summed = sumQuoteItems([
      { kind: 'material', amount: 4000 },
      { kind: 'labor', amount: 6000 },
      { kind: 'other', amount: 500 },
    ])
    expect(summed.total).toBe(10500)
    expect(summed.byKind.material).toBe(4000)
    expect(summed.byKind.labor).toBe(6000)
    expect(summed.byKind.other).toBe(500)
  })

  it('blocks edits when accepted or cancelled', () => {
    expect(() =>
      assertQuoteDraftEditable({ workflowStatus: 'accepted' }),
    ).toThrow(/不可修改/)
    expect(() =>
      assertQuoteDraftEditable({ workflowStatus: 'cancelled' }),
    ).toThrow(/不可修改/)
    expect(() =>
      assertQuoteDraftEditable({ workflowStatus: 'editing' }),
    ).not.toThrow()
    expect(() =>
      assertQuoteDraftEditable({ workflowStatus: 'exported' }),
    ).not.toThrow()
  })
})

describe('V1.1 release surface', () => {
  it('keeps online-only, same-day attendance and reply-only rules', () => {
    expect(FEATURE_FLAGS.overnightShiftsAllowed).toBe(false)
    expect(FEATURE_FLAGS.lineProactivePush).toBe(false)
    expect(FEATURE_FLAGS.autoDeductBreak).toBe(false)
  })
  it('does not advertise removed ERP routes', () => {
    const paths: string[] = []
    for (const group of MORE_MENU) for (const item of group.items) paths.push(item.path)
    for (const path of ["/inventory","/petty-cash","/suppliers","/analytics","/customers","/repairs","/complaints","/purchases"]) expect(paths).not.toContain(path)
  })
})
