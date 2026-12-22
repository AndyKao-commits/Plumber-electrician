import { beforeEach,afterEach,describe,expect,it,vi } from 'vitest'
import { switchFormalWorkspace,provisionWorkspace } from './workspaceSession'
const f=vi.hoisted(()=>({invoke:vi.fn(),verify:vi.fn(),profile:vi.fn(),sourceSignOut:vi.fn(),nextSignOut:vi.fn(),stop:vi.fn(),client:vi.fn(),pushStop:vi.fn(),online:true}))
vi.mock('./supabase',()=>({supabase:{functions:{invoke:f.invoke},auth:{signOut:f.sourceSignOut}},createWorkspaceClient:f.client,WORKSPACE_SESSION_KEY:'active-key'}))
vi.mock('./phoneNotifications',()=>({stopPhoneNotificationsOnLogout:f.pushStop}))
vi.mock('./supabaseConfig',()=>({isPreviewReadOnly:()=>false,isCanonicalWorkspaceCandidate:()=>false}))
vi.mock('@/lib/connectivity',()=>({isBrowserOnline:()=>f.online}))
const actor='00000000-0000-4000-8000-000000000011',org='00000000-0000-4000-8000-000000000012',other='00000000-0000-4000-8000-000000000013'
const target={actor_id:actor,organization_id:org,token_hash:'one-time-token'}
let storage:Map<string,string>,replace:ReturnType<typeof vi.fn>,events:EventTarget
beforeEach(()=>{
 vi.resetAllMocks();f.online=true;storage=new Map();replace=vi.fn();events=new EventTarget()
 vi.stubGlobal('window',Object.assign(events,{location:{replace}}))
 vi.stubGlobal('sessionStorage',{setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)})
 f.invoke.mockResolvedValue({data:target,error:null})
 f.verify.mockResolvedValue({data:{session:{},user:{id:actor}},error:null})
 f.profile.mockResolvedValue({data:{id:actor,organization_id:org,account_status:'active'},error:null})
 f.sourceSignOut.mockResolvedValue({error:null})
 f.nextSignOut.mockResolvedValue({error:null});f.pushStop.mockResolvedValue(undefined)
 f.client.mockReturnValue({auth:{verifyOtp:f.verify,signOut:f.nextSignOut,stopAutoRefresh:f.stop},from:()=>({select:()=>({eq:()=>({single:f.profile})})})})
})
afterEach(()=>vi.unstubAllGlobals())
describe('immutable workspace session switch',()=>{
 it('only selects by team, verifies actual actor and organization, reloads with a new tab-local key',async()=>{
  await switchFormalWorkspace(org)
  expect(f.invoke).toHaveBeenCalledWith('workspace-session',{body:{action:'switch',organizationId:org}})
  expect(f.verify).toHaveBeenCalledWith({type:'magiclink',token_hash:'one-time-token'})
  expect(f.sourceSignOut).toHaveBeenCalledWith({scope:'local'})
  expect(f.pushStop).toHaveBeenCalledOnce()
  expect(storage.get('active-key')).toMatch(/^eg-workspace-/)
  expect(replace).toHaveBeenCalledWith('/')
 })
 it('rejects a mismatched target before creating a new client',async()=>{
  f.invoke.mockResolvedValue({data:{...target,organization_id:other},error:null})
  await expect(switchFormalWorkspace(org)).rejects.toThrow()
  expect(f.client).not.toHaveBeenCalled();expect(replace).not.toHaveBeenCalled()
 })
 it('rejects a mismatched or disabled verified profile without changing the old session',async()=>{
  f.profile.mockResolvedValue({data:{id:actor,organization_id:org,account_status:'disabled'},error:null})
  await expect(switchFormalWorkspace(org)).rejects.toThrow()
  expect(f.nextSignOut).toHaveBeenCalled();expect(f.sourceSignOut).not.toHaveBeenCalled()
  expect(storage.get('active-key')).toBeUndefined();expect(replace).not.toHaveBeenCalled()
 })
 it('does not replay a switch interrupted by network changes',async()=>{
  f.verify.mockImplementation(async()=>{events.dispatchEvent(new Event('offline'));return {data:{session:{},user:{id:actor}},error:null}})
  await expect(switchFormalWorkspace(org)).rejects.toThrow(/中斷/)
  expect(f.invoke).toHaveBeenCalledOnce();expect(f.sourceSignOut).not.toHaveBeenCalled()
 })
 it('rejects a verified token for another actor and preserves the existing tab session',async()=>{
  storage.set('active-key','prior-tab-key')
  f.verify.mockResolvedValue({data:{session:{},user:{id:other}},error:null})
  await expect(switchFormalWorkspace(org)).rejects.toThrow(/驗證失敗/)
  expect(f.profile).not.toHaveBeenCalled();expect(f.nextSignOut).toHaveBeenCalled()
  expect(f.sourceSignOut).not.toHaveBeenCalled();expect(f.pushStop).not.toHaveBeenCalled()
  expect(storage.get('active-key')).toBe('prior-tab-key');expect(replace).not.toHaveBeenCalled()
 })
 it('rejects a verified actor whose organization is not the requested one',async()=>{
  f.profile.mockResolvedValue({data:{id:actor,organization_id:other,account_status:'active'},error:null})
  await expect(switchFormalWorkspace(org)).rejects.toThrow()
  expect(f.nextSignOut).toHaveBeenCalled();expect(f.sourceSignOut).not.toHaveBeenCalled()
  expect(storage.get('active-key')).toBeUndefined();expect(replace).not.toHaveBeenCalled()
 })
 it('does not carry the old team session into the new tab context even after old sign-out transport failure',async()=>{
  storage.set('active-key','prior-tab-key')
  f.sourceSignOut.mockRejectedValue(new Error('transport'))
  await switchFormalWorkspace(org)
  expect(storage.get('active-key')).toMatch(/^eg-workspace-/)
  expect(replace).toHaveBeenCalledWith('/')
 })
 it('fails closed when old notification cleanup fails',async()=>{
  f.pushStop.mockRejectedValue(new Error('cleanup'))
  await expect(switchFormalWorkspace(org)).rejects.toThrow('cleanup')
  expect(f.nextSignOut).toHaveBeenCalled();expect(f.sourceSignOut).not.toHaveBeenCalled()
  expect(storage.get('active-key')).toBeUndefined();expect(replace).not.toHaveBeenCalled()
 })
 it('provisioning submits only explicit invitation code; never a role or actor id',async()=>{
  await expect(provisionWorkspace('join',org)).resolves.toBe(org)
  expect(f.invoke).toHaveBeenCalledWith('workspace-session',{body:{action:'join',code:org}})
 })
})
