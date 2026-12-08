import { describe, expect, it } from 'vitest'
import {
  assertCanApproveAttendanceCorrection,
  assertCanApprovePurchase,
  assertSameOrganization,
  canApproveAttendanceCorrection,
  canApprovePurchase,
  hasPermission,
  mapLegacyRoleToSpec,
  PERMISSIONS,
} from './permissions'
import {
  assertQuoteAssociation,
  calcQuoteTax,
} from './rules'

describe('報價 REV-01/03', () => {
  it('兩者皆空拒絕', () => {
    expect(() => assertQuoteAssociation({})).toThrow(/工程案件/)
  })
  it('兩者同時存在拒絕', () => {
    expect(() =>
      assertQuoteAssociation({ projectId: 'a', repairCaseId: 'b' }),
    ).toThrow(/工程案件/)
  })
  it('只接受工程案件', () => {
    expect(() => assertQuoteAssociation({ projectId: 'a' })).not.toThrow()
    expect(() => assertQuoteAssociation({ repairCaseId: 'r' })).toThrow(/工程案件/)
  })
  it('稅務計算 exclusive', () => {
    const r = calcQuoteTax({ amountBeforeTax: 10000, taxMode: 'exclusive' })
    expect(r.taxAmount).toBe(500)
    expect(r.amountAfterTax).toBe(10500)
  })
})

describe('權限與組織隔離', () => {
  it('boss→owner、employee→member', () => {
    expect(mapLegacyRoleToSpec('boss')).toBe('owner')
    expect(mapLegacyRoleToSpec('employee')).toBe('member')
  })
  it('member 預設無敏感財務', () => {
    expect(hasPermission('employee', PERMISSIONS.SENSITIVE_FINANCE)).toBe(false)
  })
  it('Admin 可核准採購與發布報價，但無 finance.*', () => {
    expect(hasPermission('admin', PERMISSIONS.PURCHASE_APPROVE)).toBe(true)
    expect(hasPermission('admin', PERMISSIONS.QUOTE_PUBLISH)).toBe(true)
    expect(hasPermission('admin', PERMISSIONS.FINANCE_READ)).toBe(false)
    expect(hasPermission('admin', PERMISSIONS.FINANCE_COST_READ)).toBe(false)
    expect(hasPermission('admin', PERMISSIONS.FINANCE_WRITE)).toBe(false)
    expect(hasPermission('admin', PERMISSIONS.SENSITIVE_MARGIN)).toBe(false)
    expect(hasPermission('admin', PERMISSIONS.SENSITIVE_PAYROLL_OTHERS)).toBe(false)
    expect(hasPermission('admin', PERMISSIONS.SENSITIVE_BANK)).toBe(false)
  })
  it('self-approve 僅 Owner 可用', () => {
    expect(hasPermission('boss', PERMISSIONS.PURCHASE_SELF_APPROVE)).toBe(true)
    expect(hasPermission('owner', PERMISSIONS.PURCHASE_SELF_APPROVE)).toBe(true)
    expect(hasPermission('admin', PERMISSIONS.PURCHASE_SELF_APPROVE)).toBe(false)
  })
  it('Member 不可核准；Owner/Admin 可核准他人；Owner 可自審', () => {
    expect(canApprovePurchase({
      actorRole: 'employee',
      actorId: 'a1',
      requesterId: 'm1',
    })).toBe(false)
    expect(canApprovePurchase({
      actorRole: 'boss',
      actorId: 'boss1',
      requesterId: 'm1',
    })).toBe(true)
    expect(canApprovePurchase({
      actorRole: 'admin',
      actorId: 'admin1',
      requesterId: 'm1',
    })).toBe(true)
    expect(() =>
      assertCanApprovePurchase({
        actorRole: 'boss',
        actorId: 'same',
        requesterId: 'same',
      }),
    ).not.toThrow()
    expect(() =>
      assertCanApprovePurchase({
        actorRole: 'admin',
        actorId: 'same',
        requesterId: 'same',
      }),
    ).toThrow(/只有管理員/)
  })
  it('Member 不可發布報價；Admin/Owner 可以', () => {
    expect(hasPermission('employee', PERMISSIONS.QUOTE_PUBLISH)).toBe(false)
    expect(hasPermission('admin', PERMISSIONS.QUOTE_PUBLISH)).toBe(true)
    expect(hasPermission('boss', PERMISSIONS.QUOTE_PUBLISH)).toBe(true)
  })
  it('跨組織拒絕', () => {
    expect(() => assertSameOrganization('org-a', 'org-b')).toThrow(/其他組織/)
    expect(() => assertSameOrganization('org-a', 'org-a')).not.toThrow()
  })
  it('補打卡：Owner 可自核；Admin 只能核准他人；Member 不可', () => {
    expect(hasPermission('boss', PERMISSIONS.ATTENDANCE_CORRECT_APPROVE)).toBe(
      true,
    )
    expect(hasPermission('admin', PERMISSIONS.ATTENDANCE_CORRECT_APPROVE)).toBe(
      true,
    )
    expect(
      hasPermission('employee', PERMISSIONS.ATTENDANCE_CORRECT_APPROVE),
    ).toBe(false)
    expect(
      canApproveAttendanceCorrection({
        actorRole: 'boss',
        actorId: 'boss1',
        requesterId: 'm1',
      }),
    ).toBe(true)
    expect(
      canApproveAttendanceCorrection({
        actorRole: 'member',
        actorId: 'm1',
        requesterId: 'm2',
      }),
    ).toBe(false)
    expect(() =>
      assertCanApproveAttendanceCorrection({
        actorRole: 'boss',
        actorId: 'same',
        requesterId: 'same',
      }),
    ).not.toThrow()
    expect(() =>
      assertCanApproveAttendanceCorrection({
        actorRole: 'admin',
        actorId: 'same',
        requesterId: 'same',
      }),
    ).toThrow(/只有管理員/)
  })
})
