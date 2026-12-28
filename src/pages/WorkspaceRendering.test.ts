import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUser, AttendanceRecord } from '@/domain/types'
import { HomePage } from './HomePage'
import { AttendancePage } from './AttendancePage'
import { MorePage } from './MorePage'
import { AppShell } from '@/components/AppShell'

const fake = vi.hoisted(() => ({
  user: null as AppUser | null,
  openShift: null as AttendanceRecord | null,
  loading: false,
  refreshing: false,
  error: null as Error | null,
  historyError: null as Error | null,
  loadingHistory: false,
}))
vi.mock('@/hooks/useUser', () => ({ useUser: () => ({user:fake.user,isFormalMode:false}) }))
vi.mock('@/hooks/useAttendance', () => ({
  useAttendance: () => ({
    openShift:fake.openShift, isLoading:fake.loading,isRefreshing:fake.refreshing,error:fake.error,
    isLoadingAddress:false,addressError:null,refreshStatus:vi.fn(),
    history:[],corrections:[],pendingCorrections:[],isLoadingHistory:fake.loadingHistory,historyError:fake.historyError,
    clockIn:vi.fn(),clockOut:vi.fn(),assignSite:vi.fn(),isClockingIn:false,isClockingOut:false,isAssigningSite:false,
  }),
}))
vi.mock('@/hooks/useSites', () => ({useSites:()=>({sites:[],isLoading:false,error:null})}))
vi.mock('@/hooks/useFieldFinance', () => ({useFieldFinance:()=>({expenses:[],receipts:[]})}))
vi.mock('@/hooks/useTeam', () => ({useTeam:()=>({members:[],isLoading:false,error:null})}))
vi.mock('@/hooks/useNotices', () => ({useNotices:()=>({todos:[],unreadCount:0}),noticeKeys:{list:()=>[]}}))
vi.mock('@/components/OrgAnnouncements', () => ({AnnouncementPopup:()=>null}))
vi.mock('@/lib/supabaseRepos',()=>({supabaseRepos:{}}))

function render(path:string,node:React.ReactNode){
  return renderToStaticMarkup(h(QueryClientProvider,{client:new QueryClient()},h(MemoryRouter,{initialEntries:[path]},node)))
}
beforeEach(()=>{
  fake.user={id:'test-user',organizationId:'test-org',name:'高師傅',role:'employee',accessTemplate:'member',createdAt:'2026-01-01T00:00:00Z'}
  fake.openShift=null;fake.loading=false;fake.refreshing=false;fake.error=null;fake.loadingHistory=false;fake.historyError=null
})
describe('工作台與出勤頁的回饋',()=>{
  it('首頁尚未取得狀態時禁止打卡',()=>{
    fake.loading=true
    const html=render('/',h(HomePage))
    expect(html).toContain('讀取中…')
    expect(html).not.toContain('未上班')
    expect(html).toMatch(/class="clock-btn in" disabled=""/)
  })
  it('首頁讀取失敗時顯示錯誤及手動重新讀取',()=>{
    fake.error=new Error('無法讀取出勤狀態')
    const html=render('/',h(HomePage))
    expect(html).toContain('無法讀取出勤狀態')
    expect(html).toContain('重新讀取')
    expect(html).toMatch(/class="clock-btn in" disabled=""/)
  })
  it('首頁及出勤均顯示保存的真實地址',()=>{
    fake.openShift={id:'shift',organizationId:'test-org',userId:'test-user',status:'clocked_in',clockInAt:'2026-12-19T00:00:00Z',locationAddress:'台北市中山區錦州街'}
    const home=render('/',h(HomePage))
    const attendance=render('/attendance',h(AttendancePage))
    expect(home).toContain('台北市中山區錦州街')
    expect(attendance).toContain('台北市中山區錦州街')
    expect(home).toContain('下班打卡')
    expect(attendance).toContain('下班打卡')
  })
  it('出勤頁失敗狀態不顯示可使用的打卡按鈕；歷史讀取錯誤不冒充無紀錄',()=>{
    fake.error=new Error('讀取出勤失敗');fake.historyError=new Error('歷史讀取失敗')
    const html=render('/attendance',h(AttendancePage))
    expect(html).toContain('讀取出勤失敗')
    expect(html).toContain('歷史讀取失敗')
    expect(html).not.toContain('尚無出勤紀錄')
    expect(html).not.toContain('一鍵上班')
  })
  it('沒有出勤功能授權時不顯示首頁打卡按鈕，直達出勤頁也有提示',()=>{
    fake.user!.permissionOverrides={attendance:false}
    expect(render('/',h(HomePage))).not.toContain('一鍵上班')
    expect(render('/attendance',h(AttendancePage))).toContain('目前沒有出勤操作權限')
  })
  it('導覽依子頁呈現唯一選取狀態，師傅更多不顯示老闆限定設定',()=>{
    fake.user!.role='boss'
    const html=render('/quotes/sample',h(AppShell))
    expect(html).toMatch(/class="active" aria-current="page" href="\/expenses"/)
    expect((html.match(/aria-current="page"/g)||[])).toHaveLength(1)
    fake.user!.role='employee'
    const more=render('/more',h(MorePage))
    expect(more).not.toContain('語意培訓中心')
    expect(more).not.toContain('公告管理')
    expect(more).toContain('我的薪資')
    expect(more).toContain('href="/manage-teams?join=1"')
    expect(more).toContain('登出')
    expect(more).not.toContain('/platform-line-menu')
    expect(more).not.toContain('href="/liff"')
    fake.user!.role='boss'
    expect(render('/more',h(MorePage))).not.toContain('href="/liff"')
  })
})
