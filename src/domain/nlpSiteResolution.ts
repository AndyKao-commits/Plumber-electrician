import { normalizeWorkText } from './nlpEngine'

export interface SiteCandidate { id: string; name: string; status: string }
export type SiteResolution =
  | { status: 'missing' | 'no_match'; candidates: [] }
  | { status: 'unique'; candidates: [SiteCandidate] }
  | { status: 'ambiguous'; candidates: SiteCandidate[] }

/**
 * Accept only a list already filtered by the existing authorized site API.
 * This helper cannot decide membership or write a site ID to business records.
 */
export function resolveAuthorizedSiteHint(
  hint: string | undefined,
  authorizedSites: readonly SiteCandidate[],
): SiteResolution {
  const value = hint ? normalizeWorkText(hint).toLocaleLowerCase('zh-TW') : ''
  if (!value || value.length > 80) return { status: 'missing', candidates: [] }
  const sites = authorizedSites.filter(site =>
    site.status !== 'closed' && site.id && normalizeWorkText(site.name))
  const exact = sites.filter(site => normalizeWorkText(site.name).toLocaleLowerCase('zh-TW') === value)
  const matched = exact.length ? exact : sites.filter(site =>
    normalizeWorkText(site.name).toLocaleLowerCase('zh-TW').includes(value))
  const candidates = [...matched].sort((a, b) => a.name.localeCompare(b.name, 'zh-TW') || a.id.localeCompare(b.id))
  if (candidates.length === 0) return { status: 'no_match', candidates: [] }
  if (candidates.length === 1) return { status: 'unique', candidates: [candidates[0]] }
  return { status: 'ambiguous', candidates }
}
