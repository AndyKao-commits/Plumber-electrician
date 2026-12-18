import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { AppUser } from '@/domain/types'
import { RequireAuth } from '@/components/RequireAuth'
const fake=vi.hoisted(()=>({user:{id:'high',organizationId:'A',name:'高師傅',role:'employee',accessTemplate:'member',createdAt:'2026-12-19'} as AppUser,isLoading:false,isError:false}))
vi.mock('@/hooks/useUser',()=>({useUser:()=>({...fake,refetch:vi.fn()})}))
function child(path:string,checkRoute=true) {
  return renderToStaticMarkup(h(MemoryRouter,{initialEntries:[path]},h(RequireAuth,{checkRoute,children:h('div',null,'只有授權者可見的內容')})))
}
describe('release authorization rendering',()=>{
  it('does not mount a restricted route directly',()=>{
    expect(child('/salary')).toContain('目前無法使用此功能')
    expect(child('/salary')).not.toContain('只有授權者可見的內容')
    expect(child('/quotes/custom')).not.toContain('只有授權者可見的內容')
    expect(child('/my-salary')).toContain('只有授權者可見的內容')
    expect(child('/salary',false)).toContain('只有授權者可見的內容')
  })
  it('checks session errors before rendering cached identity protected content',()=>{
    fake.isError=true
    expect(child('/')).toContain('暫時無法確認登入狀態')
    expect(child('/')).not.toContain('只有授權者可見的內容')
    fake.isError=false
  })
})
