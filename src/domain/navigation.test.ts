import { describe, expect, it } from 'vitest'
import { activePrimaryPath, primaryNavigation } from './navigation'
import { MORE_MENU } from './rules'

describe('主要導覽', () => {
  it('管理員保留五個入口，師傅保留四個入口', () => {
    expect(primaryNavigation({ role: 'boss' }).map(x => x.path)).toEqual(['/', '/sites', '/attendance', '/expenses', '/more'])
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

describe('各角色子頁導覽', () => {
  const boss = { role: 'boss' }
  const admin = { role: 'employee', accessTemplate: 'admin' }
  const member = { role: 'employee', accessTemplate: 'member' }
  it('管理員依實際功能授權顯示主要入口，不使用老闆的資料權限', () => {
    expect(primaryNavigation(admin).map(x=>x.path)).toEqual(['/', '/sites', '/attendance', '/expenses', '/more'])
    expect(primaryNavigation({...admin,permissionOverrides:{sites:false,expenses:false}}).map(x=>x.path)).toEqual(['/', '/attendance', '/more'])
    expect(primaryNavigation({...member,permissionOverrides:{attendance:false,expenses:false}})).toEqual([{label:'首頁',path:'/'},{label:'照片',path:'/photos'},{label:'我的',path:'/more'}])
  })
  it.each([['/sites/test-1','/sites'], ['/quotes/q1','/expenses'], ['/location-checkin','/attendance'], ['/team','/attendance'], ['/profile','/more'], ['/notifications','/more'], ['/salary','/more'], ['/photos','/more'], ['/nlp-training','/more'], ['/','/']])('老闆子頁 %s → %s', (path,expected) => {
    expect(activePrimaryPath(boss,path)).toBe(expected)
  })
  it('師傅打卡、照片與我的入口隨子頁切換', () => {
    expect(activePrimaryPath(member,'/attendance')).toBe('/')
    expect(activePrimaryPath(member,'/location-checkin')).toBe('/')
    expect(activePrimaryPath(member,'/photos')).toBe('/photos')
    expect(activePrimaryPath(member,'/sites/s1')).toBe('/more')
  })
})
