import { isAccountingSelectableSiteStatus } from './siteStatus'
import type { SiteProject } from './types'

type SiteScope = Pick<SiteProject, 'id' | 'organizationId'>

/** Scope every financial row before totals, filters, actions and exports. */
export function belongsToSiteFinance(
  row: { siteId?: string | null; organizationId: string },
  scope: SiteScope,
): boolean {
  return Boolean(scope.id && scope.organizationId) &&
    row.siteId === scope.id && row.organizationId === scope.organizationId
}

/** The originating site is authoritative; never fall back to an unassigned location. */
export function resolveSiteFinanceTarget(
  scope: SiteScope,
  availableSites: readonly SiteProject[],
  organizationId?: string,
) {
  const site = availableSites.find(candidate =>
    belongsToSiteFinance({ siteId: candidate.id, organizationId: candidate.organizationId }, scope),
  )
  if (!organizationId || scope.organizationId !== organizationId || !site ||
      !isAccountingSelectableSiteStatus(site.status)) {
    throw new Error('此工地目前不可登記帳務，請重新整理確認')
  }
  return { siteId: site.id, temporaryLocationId: null, locationText: null }
}
