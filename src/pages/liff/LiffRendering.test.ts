import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUser, AttendanceRecord } from '@/domain/types'
import { LiffHubPage } from './LiffHubPage'
import { LiffAttendancePage } from './LiffAttendancePage'
import { LiffFrame } from '@/components/LiffFrame'

const fake = vi.hoisted(() => ({
  user: null as AppUser | null,
  openShift: null as AttendanceRecord | null,
  error: null as Error | null,
}))
vi.mock('@/hooks/useUser', () => ({ useUser: () => ({user:fake.user,isFormalMode:false}) }))
vi.mock('@/hooks/useAttendance', () => ({
  useAttendance: () => ({
    openShift:fake.openShift, isLoading:false, error:fake.error,
    clockIn:vi.fn(),clockOut:vi.fn(),assignSite:vi.fn(),isClockingIn:false,isClockingOut:false,isAssigningSite:false,
  }),
}))
vi.mock('@/hooks/useSites', () => ({useSites:()=>({sites:[]})}))
vi.mock('@/lib/liffApp',()=>({
  isLiffConfigured:()=>false,isLikelyLineWebView:()=>false,ensureLiffReady:async()=>false,closeLiffWindow:async()=>({ok:false}),
}))
vi.mock('@/lib/supabaseRepos',()=>({supabaseRepos:{getCurrentOrganization:vi.fn()}}))
vi.mock('@/pages/PhotosPage',()=>({PhotosPage:()=>h('div',null,'照片頁')}))
vi.mock('@/pages/TodosPage',()=>({TodosPage:()=>h('div',null,'待辦頁')}))

function render(path:string,node:React.ReactNode){
  return renderToStaticMarkup(h(QueryClientProvider,{client:new QueryClient()},h(MemoryRouter,{initialEntries:[path]},node)))
}
beforeEach(()=>{
  fake.user={id:'test-user',organizationId:'test-org',name:'測試師傅',role:'employee',accessTemplate:'member',createdAt:'2026-01-01T00:00:00Z'}
  fake.openShift=null
  fake.error=null
})

describe('LINE workspace initial markup',()=>{
  it('renders the account and six real routes without a duplicated web tab bar',()=>{
    const html=render('/liff',h(LiffHubPage))
    expect(html).toContain('測試師傅')
    expect(html).toContain('工程管家')
    expect(html).not.toContain('（示範）')
    expect(html).toContain('LINE 工作選單')
    expect((html.match(/class="liff-action-card /g)||[]).length).toBe(6)
    expect(html).not.toContain('bottom-nav')
  })
  it('hides restricted modules and rejects their direct frame content',()=>{
    fake.user!.permissionOverrides={photos:false,attendance:false}
    const html=render('/liff',h(LiffHubPage))
    expect(html).not.toContain('上傳照片')
    expect(html).not.toContain('出勤打卡')
    expect(html).not.toContain('紀錄地點')
    const protectedMarkup=render('/liff/photos',h(LiffFrame,{title:'照片',feature:'photos',children:h('span',null,'不應顯示的模組')}))
    expect(protectedMarkup).toContain('權限不足')
    expect(protectedMarkup).not.toContain('不應顯示的模組')
  })
  it('makes missing attendance address explicit and disables both commands on a failed status query',()=>{
    const html=render('/liff/attendance',h(LiffAttendancePage))
    expect(html).toContain('未上班')
    expect(html).toContain('打卡時自動取得地址')
    expect(html).toMatch(/class="clock-btn out liff-large-action" disabled=""/)
    fake.error=new Error('無法讀取出勤狀態')
    const failed=render('/liff/attendance',h(LiffAttendancePage))
    expect(failed).toContain('無法讀取出勤狀態')
    expect(failed).toMatch(/class="clock-btn in liff-large-action" disabled=""/)
    expect(failed).toMatch(/class="clock-btn out liff-large-action" disabled=""/)
  })
})
