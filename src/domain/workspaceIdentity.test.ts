import { describe, expect, it } from 'vitest'
import { workspaceMark } from './workspaceIdentity'
import { roleLevelNameOf } from './roleGroups'
import { primaryNavigation } from './navigation'
import { previewTeamOptions, previewTeamsEnabled } from '@/lib/workspacePreviewTeams'

describe('全站統一團隊識別',()=>{
  it('使用團隊簡稱，沒有名稱時保留可辨識的圖示',()=>{
    expect(workspaceMark('偉豐工程')).toBe('WF')
    expect(workspaceMark('宏誠水電')).toBe('HC')
    expect(workspaceMark(' 新北工程股份有限公司 ')).toBe('新北')
    expect(workspaceMark('')).toBe('工')
  })
  it('老闆、管理員和師傅各自顯示正確角色',()=>{
    expect(roleLevelNameOf({role:'boss'})).toBe('團隊老闆')
    expect(roleLevelNameOf({role:'employee',accessTemplate:'admin'})).toBe('管理員')
    expect(roleLevelNameOf({role:'employee',accessTemplate:'member'})).toBe('師傅')
    expect(primaryNavigation({role:'employee',accessTemplate:'admin'}).map(x=>x.label)).toEqual(['首頁','工地','出勤','收支','更多'])
    expect(primaryNavigation({role:'employee',accessTemplate:'member'}).map(x=>x.label)).toEqual(['打卡','記帳','照片','我的'])
  })
  it('正式程式碼不啟用本機模擬跨團隊功能',()=>{
    expect(previewTeamsEnabled).toBe(false)
    expect(previewTeamOptions(null)).toEqual([])
  })
})
