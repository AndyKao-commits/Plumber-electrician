import { describe, expect, it } from 'vitest'
import { primaryNavigation } from './navigation'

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
