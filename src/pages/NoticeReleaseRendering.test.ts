import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient,QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { AppNotice, AppUser } from '@/domain/types'
import { NotificationsPage } from './NotificationsPage'
import { TodosPage } from './TodosPage'
const fake=vi.hoisted(()=>({
  user:{id:'high',organizationId:'A',name:'高師傅',role:'employee',accessTemplate:'member',createdAt:'2026-12-19'} as AppUser,
  error:null as Error|null,
  isLoading:false,
  notices:[] as AppNotice[],
}))
vi.mock('@/hooks/useUser',()=>({useUser:()=>({user:fake.user}),userKeys:{directory:()=>['user','directory']}}))
vi.mock('@/hooks/useSites',()=>({useSites:()=>({sites:[],isLoading:false})}))
vi.mock('@/hooks/useNotices',()=>({useNotices:()=>({notices:fake.notices,error:fake.error,isLoading:fake.isLoading,refetch:vi.fn()}),noticeKeys:{list:()=>['notices']}}))
vi.mock('@/components/TestPhoneNotification',()=>({TestPhoneNotification:()=>null}))
function render(ui:React.ReactNode,path:string){
  return renderToStaticMarkup(h(QueryClientProvider,{client:new QueryClient()},h(MemoryRouter,{initialEntries:[path]},ui)))
}
describe('notification and todo release states',()=>{
  it('errors are shown rather than an empty list',()=>{
    fake.error=new Error('read failed')
    expect(render(h(NotificationsPage),'/notifications')).toContain('通知讀取失敗')
    expect(render(h(NotificationsPage),'/notifications')).not.toContain('目前沒有通知')
    expect(render(h(TodosPage),'/todos')).toContain('待辦讀取失敗')
    expect(render(h(TodosPage),'/todos')).not.toContain('目前沒有待辦')
    fake.error=null
  })
  it('does not render rows from another account or organization',()=>{
    const own:AppNotice={id:'n1',organizationId:'A',userId:'high',kind:'todo',title:'本團隊的待辦',detail:'施工',status:'open',unread:true,createdAt:'2026-12-19T00:00:00Z'}
    fake.notices=[own,{...own,id:'n2',organizationId:'B',title:'另一團隊的私密待辦'},{...own,id:'n3',userId:'other',title:'他人待辦'}]
    for(const [page,path] of [[h(NotificationsPage),'/notifications'],[h(TodosPage),'/todos']] as const){
      const html=render(page,path)
      expect(html).toContain('本團隊的待辦')
      expect(html).not.toContain('另一團隊的私密待辦')
      expect(html).not.toContain('他人待辦')
    }
  })
})
