import { describe, expect, it } from 'vitest'
import type { SiteProject } from './types'
import { belongsToSiteFinance, resolveSiteFinanceTarget } from './siteFinanceScope'

const site: SiteProject = { id: 's1', organizationId: 'org1', name: '阿德東湖', kind: 'formal',
  status: 'active', createdAt: '', updatedAt: '', version: 1 }
const other = { ...site, id: 's2' }

describe('工地帳務範圍', () => {
  it('同時限制工地及團隊，排除未關聯紀錄', () => {
    expect(belongsToSiteFinance({ siteId: 's1', organizationId: 'org1' }, site)).toBe(true)
    expect(belongsToSiteFinance({ siteId: 's2', organizationId: 'org1' }, site)).toBe(false)
    expect(belongsToSiteFinance({ siteId: 's1', organizationId: 'org2' }, site)).toBe(false)
    expect(belongsToSiteFinance({ siteId: null, organizationId: 'org1' }, site)).toBe(false)
  })
  it('支出、收款、代墊皆只可使用來源工地，而非其他可用工地', () => {
    expect(resolveSiteFinanceTarget(site, [other, site], 'org1')).toEqual({
      siteId: 's1', temporaryLocationId: null, locationText: null,
    })
  })
  it('缺少授權工地、不同團隊或未登入時拒絕，不降級到未指定工地', () => {
    expect(() => resolveSiteFinanceTarget(site, [other], 'org1')).toThrow()
    expect(() => resolveSiteFinanceTarget(site, [{ ...site, organizationId: 'org2' }], 'org1')).toThrow()
    expect(() => resolveSiteFinanceTarget(site, [site], 'org2')).toThrow()
    expect(() => resolveSiteFinanceTarget(site, [site], undefined)).toThrow()
  })
  it('沿用已結案與保固中的新增限制，包括過時的工地頁面狀態', () => {
    expect(() => resolveSiteFinanceTarget(site, [{ ...site, status: 'closed' }], 'org1')).toThrow()
    expect(() => resolveSiteFinanceTarget(site, [{ ...site, status: 'warranty' }], 'org1')).toThrow()
    expect(resolveSiteFinanceTarget(site, [{ ...site, status: 'pending_close' }], 'org1').siteId).toBe('s1')
  })
})
