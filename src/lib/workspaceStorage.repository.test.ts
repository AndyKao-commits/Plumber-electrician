import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
import type { AppUser } from '@/domain/types'
import { getTeamStorageUsage,readPersonalCover,savePersonalCover } from './workspaceStorage'

const f=vi.hoisted(()=>({getCurrentUser:vi.fn(),from:vi.fn(),rpc:vi.fn(),list:vi.fn(),download:vi.fn(),upload:vi.fn(),remove:vi.fn(),online:true}))
vi.mock('@/lib/supabaseRepos',()=>({supabaseRepos:{getCurrentUser:f.getCurrentUser}}))
vi.mock('@/lib/supabase',()=>({supabase:{storage:{from:f.from},rpc:f.rpc}}))
vi.mock('@/lib/connectivity',()=>({isBrowserOnline:()=>f.online}))
const own='00000000-0000-4000-8000-000000000001'
const other='00000000-0000-4000-8000-000000000002'
const user={id:own,organizationId:'team-A',name:'CI',role:'employee',createdAt:'2026-01-01'} as AppUser
const jpeg='data:image/jpeg;base64,'+btoa(String.fromCharCode(255,216,255,217))
let events:EventTarget
beforeEach(()=>{
  vi.resetAllMocks()
  f.online=true
  events=new EventTarget()
  vi.stubGlobal('window',events)
  f.getCurrentUser.mockResolvedValue(user)
  f.rpc.mockResolvedValue({data:own,error:null})
  f.from.mockReturnValue({list:f.list,download:f.download,upload:f.upload,remove:f.remove})
})
afterEach(()=>vi.unstubAllGlobals())
describe('workspace usage repository',()=>{
  it('does not request arbitrary organizations and rejects a mismatched result',async()=>{
    f.rpc.mockResolvedValue({data:{organization_id:'team-B',used_bytes:'100',quota_bytes:'2000000000',object_count:1,unknown_size_count:0},error:null})
    await expect(getTeamStorageUsage(user)).rejects.toThrow(/團隊身分/)
    expect(f.rpc).toHaveBeenCalledWith('current_team_storage_usage')
    await expect(getTeamStorageUsage({...user,organizationId:'team-B'})).rejects.toThrow()
    expect(f.rpc).toHaveBeenCalledTimes(1)
  })
})
describe('private cover repository',()=>{
  it('does not access another account or write while disconnected',async()=>{
    await expect(readPersonalCover(other)).rejects.toThrow()
    await expect(savePersonalCover(other,jpeg)).rejects.toThrow()
    f.online=false
    await expect(savePersonalCover(own,jpeg)).rejects.toThrow()
    expect(f.from).not.toHaveBeenCalled()
  })
  it('loads the single personal object; absence and network failure differ',async()=>{
    f.list.mockResolvedValueOnce({data:[],error:null})
    await expect(readPersonalCover(own)).resolves.toBeNull()
    f.list.mockResolvedValueOnce({data:null,error:{message:'network error'}})
    await expect(readPersonalCover(own)).rejects.toThrow()
    f.list.mockResolvedValueOnce({data:[{name:'cover.jpg'}],error:null})
    f.download.mockResolvedValueOnce({data:new Blob([Uint8Array.of(255,216,255,217)],{type:'image/jpeg'}),error:null})
    await expect(readPersonalCover(own)).resolves.toBe(jpeg)
    expect(f.download).toHaveBeenCalledWith(own+'/cover.jpg',{}, {cache:'no-store'})
  })
  it('overwrites exactly one own file, then restores default using the Storage API',async()=>{
    f.upload.mockResolvedValue({error:null})
    f.remove.mockResolvedValue({error:null})
    await expect(savePersonalCover(own,jpeg)).resolves.toBe(jpeg)
    expect(f.upload).toHaveBeenCalledWith(own+'/cover.jpg',expect.any(Blob),{contentType:'image/jpeg',upsert:true,cacheControl:'0'})
    await expect(savePersonalCover(own,null)).resolves.toBeNull()
    expect(f.remove).toHaveBeenCalledWith([own+'/cover.jpg'])
  })
  it('does not retry or report success across an interrupted operation',async()=>{
    f.upload.mockImplementation(async()=>{events.dispatchEvent(new Event('offline'));events.dispatchEvent(new Event('online'));return {error:null}})
    await expect(savePersonalCover(own,jpeg)).rejects.toThrow(/中斷/)
    expect(f.upload).toHaveBeenCalledTimes(1)
  })
  it('reports failed cloud writes rather than local success',async()=>{
    f.upload.mockResolvedValue({error:{message:'network failure'}})
    await expect(savePersonalCover(own,jpeg)).rejects.toThrow()
    expect(f.upload).toHaveBeenCalledTimes(1)
  })
})
