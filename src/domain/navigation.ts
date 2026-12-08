import { hasFeature } from './featureAccess'
import { isBossLike } from './roleGroups'

type NavUser = Parameters<typeof hasFeature>[0]

export function primaryNavigation(user: NavUser): Array<{ label: string; path: string }> {
  if (isBossLike(user)) return [
    { label: '首頁', path: '/' },
    { label: '工地', path: '/sites' },
    { label: '收支', path: '/expenses' },
    { label: '出勤', path: '/attendance' },
    { label: '更多', path: '/more' },
  ]
  return [
    { label: '打卡', path: '/' },
    { label: '記帳', path: '/expenses' },
    ...(hasFeature(user, 'photos') ? [{ label: '照片', path: '/photos' }] : []),
    { label: '我的', path: '/more' },
  ]
}
