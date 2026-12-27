import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUser, AttendanceRecord } from '@/domain/types'
import { LiffHubPage } from './LiffHubPage'
import { LiffAttendancePage } from './LiffAttendancePage'
import { CandidateLiffGate } from '@/components/CandidateLiffGate'
import { LiffFrame } from '@/components/LiffFrame'

const fake = vi.hoisted(() => ({
  user: null as AppUser | null,
  openShift: null as AttendanceRecord | null,
  error: null as Error | null,
  canonical: false,
}))
vi.mock('@/hooks/useUser', () => ({ useUser: () => ({user:fake.user,isFormalMode:false}) }))
vi.mock('@/hooks/useAttendance', () => ({
  useAttendance: () => ({
    openShift:fake.openShift, isLoading:false, error:fake.error,
    clockIn:vi.fn(),clockOut:vi.fn(),assignSite:vi.fn(),isClockingIn:false,isClockingOut:false,isAssigningSite:false,
  }),
}))
vi.mock('@/hooks/useSites', () => ({useSites:()=>({sites:[]})}))
vi.mock('@/lib/supabaseConfig',async importOriginal=>({...await importOriginal<typeof import('@/lib/supabaseConfig')>(),isCanonicalWorkspaceCandidate:()=>fake.canonical}))
vi.mock('@/lib/candidateLiffScope',()=>({candidateLiffEpoch:()=>null,confirmCandidateLiffScope:vi.fn()}))
vi.mock('@/lib/liffApp',()=>({
  currentLiffApplicationSearch:(search:string)=>search,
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
  fake.canonical=false
})

describe('LINE workspace initial markup',()=>{
  it('checks attendance and location without asking for manual team confirmation',()=>{
    fake.canonical=true
    for(const path of ['/liff/attendance','/liff/location/']){
      const html=render(path,h(CandidateLiffGate,{children:'protected work'}))
      expect(html).toContain('載入中')
      expect(html).not.toContain('確認目前團隊')
      expect(html).not.toContain('protected work')
    }
    expect(render('/liff/expense',h(CandidateLiffGate,{children:'protected work'}))).toContain('確認目前團隊')
  })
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
    const first=html.indexOf('aria-label="上班與下班打卡"')
    const second=html.indexOf('一鍵上班',first)
    const third=html.indexOf('下班打卡</button>',second)
    expect(first).toBeGreaterThan(-1)
    expect(second).toBeGreaterThan(first)
    expect(third).toBeGreaterThan(second)
    expect(html.indexOf('class="liff-clock-info"')).toBeGreaterThan(third)
    expect(html).toMatch(/class="clock-btn out liff-large-action" disabled=""/)
    fake.error=new Error('無法讀取出勤狀態')
    const failed=render('/liff/attendance',h(LiffAttendancePage))
    expect(failed).toContain('無法讀取出勤狀態')
    expect(failed).toMatch(/class="clock-btn in liff-large-action" disabled=""/)
    expect(failed).toMatch(/class="clock-btn out liff-large-action" disabled=""/)
  })
})
