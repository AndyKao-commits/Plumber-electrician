import { describe, expect, it } from 'vitest'
import { hasPermission, PERMISSIONS } from '@/domain/permissions'
import {
  isBossLike,
  isPrimaryBoss,
  permissionRoleOf,
  templateToAccessFields,
} from '@/domain/roleGroups'

describe('roleGroups', () => {
  it('maps legacy finance template to member without extra finance access', () => {
    const fields = templateToAccessFields('finance')
    expect(fields.accessTemplate).toBe('member')
    expect(fields.financeAuthorized).toBe(false)
    expect(fields.features.expenses).toBe(true)
    expect(fields.features.site_delete).toBe(false)
  })

  it('permissionRoleOf prefers accessTemplate for employees', () => {
    expect(
      permissionRoleOf({ role: 'employee', accessTemplate: 'admin' }),
    ).toBe('admin')
    expect(permissionRoleOf({ role: 'boss', accessTemplate: 'member' })).toBe(
      'boss',
    )
  })

  it('owner template employee is boss-like for operations', () => {
    const delegate = { role: 'employee', accessTemplate: 'owner' as const }
    expect(isPrimaryBoss(delegate)).toBe(false)
    expect(isBossLike(delegate)).toBe(true)
    expect(permissionRoleOf(delegate)).toBe('boss')
  })

  it('admin template can approve purchases without finance.read', () => {
    const role = permissionRoleOf({
      role: 'employee',
      accessTemplate: 'admin',
    })
    expect(hasPermission(role, PERMISSIONS.PURCHASE_APPROVE)).toBe(true)
    expect(hasPermission(role, PERMISSIONS.FINANCE_READ)).toBe(false)
  })
})

 describe('V1.1 authority matrix', () => {
  it('owner and delegated manager have identical permissions even with stale flags', () => {
    const owner = permissionRoleOf({role:'boss'})
    const manager = permissionRoleOf({role:'employee',accessTemplate:'owner'})
    for (const permission of Object.values(PERMISSIONS)) {
      expect(hasPermission(owner,permission)).toBe(true)
      expect(hasPermission(manager,permission,{financeAuthorized:false,payrollAuthorized:false})).toBe(true)
    }
  })
  it.each(['admin','member','employee','finance'])('legacy flags cannot elevate %s', role => {
    for (const permission of [PERMISSIONS.FINANCE_READ,PERMISSIONS.FINANCE_COST_READ,PERMISSIONS.FINANCE_WRITE,PERMISSIONS.SENSITIVE_FINANCE,PERMISSIONS.SENSITIVE_MARGIN,PERMISSIONS.SENSITIVE_BANK,PERMISSIONS.SENSITIVE_PAYROLL_OTHERS,PERMISSIONS.SENSITIVE_ACCESS_CONTROL]) {
      expect(hasPermission(role,permission,{financeAuthorized:true,payrollAuthorized:true})).toBe(false)
    }
  })
})
