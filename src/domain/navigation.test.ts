import { describe, expect, it } from 'vitest'
import { primaryNavigation } from './navigation'
import { MORE_MENU } from './rules'

describe('主要導覽', () => {
  it('管理員保留五個入口，師傅保留四個入口', () => {
    expect(primaryNavigation({ role: 'boss' }).map(x => x.path)).toEqual(['/', '/sites', '/expenses', '/attendance', '/more'])
    expect(primaryNavigation({ role: 'employee', accessTemplate: 'member' }).map(x => x.path)).toEqual(['/', '/expenses', '/photos', '/more'])
  })
  it('沒有照片權限不顯示照片入口，管理員授權同等者仍看到管理者導覽', () => {
    expect(primaryNavigation({ role: 'employee', accessTemplate: 'member', permissionOverrides: { photos: false } }).map(x => x.path)).toEqual(['/', '/expenses', '/more'])
    expect(primaryNavigation({ role: 'employee', accessTemplate: 'owner' }).length).toBe(5)
  })
})

describe('公告管理入口', () => {
  it('僅在管理區塊顯示一個管理員專屬入口，位於設定之前', () => {
    const group = MORE_MENU.find(group => group.id === 'management')
    expect(group?.items[0]).toMatchObject({ id: 'announcements', label: '公告管理', path: '/announcements', bossOnly: true })
    expect(group?.items[1].id).toBe('settings')
    expect(MORE_MENU.flatMap(group => [...group.items] as readonly { path: string }[]).filter(item => item.path === '/announcements')).toHaveLength(1)
  })
})
