import { hasFeature, type FeatureKey } from './featureAccess'
import { isBossLike } from './roleGroups'

type RouteUser = Parameters<typeof hasFeature>[0]
type Rule = FeatureKey | 'boss' | 'signed-in'
const rules: Record<string, Rule> = {
  '/': 'signed-in', '/more': 'signed-in', '/profile': 'signed-in',
  '/manage-teams': 'signed-in', '/notifications': 'signed-in', '/my-salary': 'signed-in',
  '/sites': 'sites', '/attendance': 'attendance', '/location-checkin': 'attendance',
  '/team': 'attendance', '/reports': 'sites', '/photos': 'photos', '/todos': 'todos',
  '/expenses': 'expenses', '/quotes': 'quotes', '/access': 'account',
  '/salary': 'boss', '/settings': 'boss', '/platform-line-menu': 'boss', '/audit': 'boss',
  '/announcements': 'boss', '/nlp-training': 'boss', '/nlp-test': 'boss',
  '/liff': 'signed-in', '/liff/attendance': 'attendance', '/liff/location': 'attendance',
  '/liff/expense': 'expenses', '/liff/photos': 'photos', '/liff/todos': 'todos',
}
/** Frontend entrance guard. Server RLS remains the authorization boundary.
 * Match child routes using the same rule as the parent (e.g. quote/site details).
 */
export function workspaceRouteAllowed(user: RouteUser, path: string): boolean {
  if (!user || !path.startsWith('/') || path.startsWith('//') || path.includes(String.fromCharCode(92))) return false
  const pathname=path.split(/[?#]/)[0].replace(/\/+$/, '') || '/'
  const segments=pathname.split('/').filter(Boolean)
  const route=segments[0]==='liff' ? '/'+segments.slice(0,2).join('/') : '/'+(segments[0]??'')
  const rule=rules[route]
  if (!rule) return false
  if (rule==='signed-in') return true
  if (rule==='boss') return isBossLike(user)
  return hasFeature(user,rule)
}
