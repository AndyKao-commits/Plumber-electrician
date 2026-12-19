import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUser, AttendanceRecord } from '@/domain/types'
import { LiffHubPage } from './LiffHubPage'
import { LiffAttendancePage } from './LiffAttendancePage'
import { LiffExpensePage } from './LiffExpensePage'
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
vi.mock('@/hooks/useExpenseCategories',()=>({useExpenseCategories:()=>({categories:[{id:'material',name:'材料費'}],isLoading:false})}))
vi.mock('@/hooks/useTemporaryLocations',()=>({useTemporaryLocations:()=>({temporaryLocations:[{id:'temp',name:'臨時工地'}]})}))
vi.mock('@/hooks/useQuotes',()=>({useQuotes:()=>({quotes:[]})}))
vi.mock('@/hooks/useFieldFinance',()=>({useFieldFinance:()=>({createExpense:vi.fn(),createAdvance:vi.fn(),createReceipt:vi.fn()})}))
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
    expect(html).toContain('偉豐工程（示範）')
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
  it('shows only the next valid clock action and disables it on a failed status query',()=>{
    const html=render('/liff/attendance',h(LiffAttendancePage))
    expect(html).toContain('未上班')
    expect(html).toContain('打卡時自動取得地址')
    expect(html).toContain('上班打卡')
    expect(html).not.toContain('下班打卡')
    expect(html).toContain('重新定位')
    expect(html).toContain('今日尚無打卡紀錄')
    fake.error=new Error('無法讀取出勤狀態')
    const failed=render('/liff/attendance',h(LiffAttendancePage))
    expect(failed).toContain('無法讀取出勤狀態')
    expect(failed).toMatch(/class="clock-btn in liff-large-action" disabled=""/)
    expect(failed).not.toContain('下班打卡')
  })
  it('preserves optional site selection, receipt entry, and both payment choices in the amount-first form',()=>{
    const html=render('/liff/expense',h(LiffExpensePage))
    expect(html).toContain('新增支出')
    expect(html).toContain('收款')
    expect(html).toContain('公司支付')
    expect(html).toContain('個人代墊')
    expect(html).toContain('可不選工地')
    expect(html).toContain('未指定地點')
    expect(html).toContain('臨時工地')
    expect(html).toContain('材料費')
    expect(html).toContain('拍攝／上傳收據')
    expect(html.indexOf('id="liff-exp-amt"')).toBeLessThan(html.indexOf('id="liff-category"'))
    expect(html).toMatch(/type="submit" class="clock-btn in liff-large-action" disabled=""/)
    expect(html).not.toContain('bottom-nav')
  })
  it('shows the verified clock-in address and only the clock-out action while working',()=>{
    fake.openShift={id:'shift',organizationId:'test-org',userId:'test-user',status:'clocked_in',clockInAt:'2026-12-19T00:00:00Z',locationAddress:'台北市中山區錦州街'}
    const html=render('/liff/attendance',h(LiffAttendancePage))
    expect(html).toContain('上班中')
    expect(html).toContain('台北市中山區錦州街')
    expect(html).toContain('下班打卡')
    expect(html).not.toContain('上班打卡')
    expect(html).toContain('href="/liff/location"')
    expect(html).toContain('查看或切換團隊')
    expect(html).not.toContain('bottom-nav')
  })
})
