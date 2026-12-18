import { hasFeature } from './featureAccess'
import { isBossLike, permissionRoleOf } from './roleGroups'

type NavUser = Parameters<typeof hasFeature>[0]

export function primaryNavigation(user: NavUser): Array<{ label: string; path: string }> {
  const management = isBossLike(user) || Boolean(user && permissionRoleOf(user) === 'admin')
  if (management) return [
    { label: '首頁', path: '/' },
    ...(hasFeature(user, 'sites') ? [{ label: '工地', path: '/sites' }] : []),
    ...(hasFeature(user, 'attendance') ? [{ label: '出勤', path: '/attendance' }] : []),
    ...(hasFeature(user, 'expenses') ? [{ label: '收支', path: '/expenses' }] : []),
    { label: '更多', path: '/more' },
  ]
  return [
    { label: hasFeature(user, 'attendance') ? '打卡' : '首頁', path: '/' },
    ...(hasFeature(user, 'expenses') ? [{ label: '記帳', path: '/expenses' }] : []),
    ...(hasFeature(user, 'photos') ? [{ label: '照片', path: '/photos' }] : []),
    { label: '我的', path: '/more' },
  ]
}

/** One section stays selected throughout its child routes. */
export function activePrimaryPath(user: NavUser, pathname: string): string {
  const section = '/' + (pathname.split('/').filter(Boolean)[0] ?? '')
  const paths = primaryNavigation(user).map(item => item.path)
  if (paths.includes(section)) return section
  if (['/attendance', '/location-checkin'].includes(section)) return paths.includes('/attendance') ? '/attendance' : '/'
  if (section === '/team' && paths.includes('/attendance')) return '/attendance'
  if (section === '/quotes' && paths.includes('/expenses')) return '/expenses'
  return '/more'
}
