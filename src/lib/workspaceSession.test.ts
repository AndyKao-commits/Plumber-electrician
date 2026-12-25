import { beforeEach,afterEach,describe,expect,it,vi } from 'vitest'
import { switchFormalWorkspace,provisionWorkspace,createWorkspaceInvite,leaveJoinedWorkspace,endDepartedWorkspaceSession,getWorkspaceClosureStatus,requestWorkspaceClosure,cancelWorkspaceClosure } from './workspaceSession'
const f=vi.hoisted(()=>({invoke:vi.fn(),rpc:vi.fn(),candidate:false,verify:vi.fn(),profile:vi.fn(),sourceSignOut:vi.fn(),nextSignOut:vi.fn(),stop:vi.fn(),client:vi.fn(),pushStop:vi.fn(),online:true}))
vi.mock('./supabase',()=>({supabase:{rpc:f.rpc,functions:{invoke:f.invoke},auth:{signOut:f.sourceSignOut,stopAutoRefresh:f.stop}},createWorkspaceClient:f.client,WORKSPACE_SESSION_KEY:'active-key'}))
vi.mock('./phoneNotifications',()=>({stopPhoneNotificationsOnLogout:f.pushStop}))
vi.mock('./supabaseConfig',()=>({isPreviewReadOnly:()=>false,isCanonicalWorkspaceCandidate:()=>f.candidate}))
vi.mock('@/lib/connectivity',()=>({isBrowserOnline:()=>f.online}))
const actor='00000000-0000-4000-8000-000000000011',org='00000000-0000-4000-8000-000000000012',other='00000000-0000-4000-8000-000000000013'
const target={actor_id:actor,organization_id:org,token_hash:'one-time-token'}
let storage:Map<string,string>,replace:ReturnType<typeof vi.fn>,events:EventTarget
beforeEach(()=>{
 vi.resetAllMocks();f.online=true;f.candidate=false;storage=new Map();replace=vi.fn();events=new EventTarget()
 vi.stubGlobal('window',Object.assign(events,{location:{replace}}))
 vi.stubGlobal('sessionStorage',{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)})
 f.invoke.mockResolvedValue({data:target,error:null})
 f.verify.mockResolvedValue({data:{session:{},user:{id:actor}},error:null})
 f.profile.mockResolvedValue({data:{id:actor,organization_id:org,account_status:'active'},error:null})
 f.sourceSignOut.mockResolvedValue({error:null})
 f.nextSignOut.mockResolvedValue({error:null});f.pushStop.mockResolvedValue(undefined)
 f.client.mockReturnValue({auth:{verifyOtp:f.verify,signOut:f.nextSignOut,stopAutoRefresh:f.stop},from:()=>({select:()=>({eq:()=>({single:f.profile})})})})
})
afterEach(()=>vi.unstubAllGlobals())
describe('immutable workspace session switch',()=>{
 it('discards a confirmed sole departure tab even if remote sign-out fails',async()=>{
  f.candidate=true
  const key='eg-workspace-00000000-0000-4000-8000-000000000011'
  storage.set('active-key',key);storage.set(key,'local credential')
  f.sourceSignOut.mockRejectedValueOnce(Error('offline'))
  await endDepartedWorkspaceSession()
  expect(f.stop).toHaveBeenCalledOnce()
  expect(storage.has(key)).toBe(false)
  expect(storage.has('active-key')).toBe(false)
  expect(replace).toHaveBeenCalledWith('/login')
 })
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

describe('canonical team provisioning',()=>{
 beforeEach(()=>{f.candidate=true;f.rpc.mockResolvedValue({data:{organization_id:org},error:null})})
 it('joins and creates via the scoped RPC without an actor, role or legacy fallback',async()=>{
  await expect(provisionWorkspace('join',' '+org+' ')).resolves.toBe(org)
  await expect(provisionWorkspace('create',' 台北工程 ')).resolves.toBe(org)
  expect(f.rpc.mock.calls).toEqual([
   ['candidate_provision_my_workspace',{p_invite:org,p_name:null}],
   ['candidate_provision_my_workspace',{p_invite:null,p_name:'台北工程'}],
  ])
  expect(f.invoke).not.toHaveBeenCalled();expect(replace).not.toHaveBeenCalled()
 })
 it('rejects invalid input and never retries denied or offline provisioning',async()=>{
  await expect(provisionWorkspace('join','invalid')).rejects.toThrow('邀請碼')
  await expect(provisionWorkspace('create','A')).rejects.toThrow()
  expect(f.rpc).not.toHaveBeenCalled()
  f.rpc.mockResolvedValue({data:null,error:{code:'23505'}})
  await expect(provisionWorkspace('create','台北工程')).rejects.toThrow('團隊上限')
  f.online=false
  await expect(provisionWorkspace('join',org)).rejects.toThrow()
  expect(f.rpc).toHaveBeenCalledOnce();expect(f.invoke).not.toHaveBeenCalled()
 })
 it('issues an invitation through the existing scoped owner RPC',async()=>{
  f.rpc.mockResolvedValue({data:{code:org,expires_at:'2026-12-23T00:00:00Z'},error:null})
  await expect(createWorkspaceInvite('admin')).resolves.toEqual({code:org,expiresAt:'2026-12-23T00:00:00Z'})
  expect(f.rpc).toHaveBeenCalledWith('workspace_create_invite',{p_role:'admin'})
 })
})

describe('candidate team departure',()=>{
 it('uses the exact membership instance, checks confirmation, and leaves current scope intact',async()=>{
  f.candidate=true;f.rpc.mockResolvedValue({data:org,error:null})
  await expect(leaveJoinedWorkspace(actor,org)).resolves.toBeUndefined()
  expect(f.rpc).toHaveBeenCalledWith('candidate_leave_joined_workspace',{p_membership:actor})
  expect(f.invoke).not.toHaveBeenCalled();expect(replace).not.toHaveBeenCalled()
 })
 it('never retries or accepts a mismatched departure response',async()=>{
  f.candidate=true;f.rpc.mockResolvedValue({data:other,error:null})
  await expect(leaveJoinedWorkspace(actor,org)).rejects.toThrow()
  f.rpc.mockResolvedValue({data:null,error:{code:'55000'}})
  await expect(leaveJoinedWorkspace(actor,org)).rejects.toThrow('未下班')
  f.online=false
  await expect(leaveJoinedWorkspace(actor,org)).rejects.toThrow()
  expect(f.rpc).toHaveBeenCalledTimes(2)
 })
 it('refuses legacy and invalid membership requests without a write',async()=>{
  await expect(leaveJoinedWorkspace(actor,org)).rejects.toThrow()
  f.candidate=true
  await expect(leaveJoinedWorkspace('invalid',org)).rejects.toThrow()
  expect(f.rpc).not.toHaveBeenCalled()
 })
})

describe('candidate workspace closure request',()=>{
 const status={request_id:actor,organization_id:org,requested_at:'2026-12-23T00:00:00Z',scheduled_for:'2026-12-30T00:00:00Z',can_cancel:true}
 beforeEach(()=>{f.candidate=true})
 it('reads, schedules, and cancels only explicit scoped identifiers',async()=>{
  f.rpc.mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:status,error:null}).mockResolvedValueOnce({data:true,error:null})
  await expect(getWorkspaceClosureStatus(org)).resolves.toBeNull()
  await expect(requestWorkspaceClosure(org)).resolves.toEqual({requestId:actor,organizationId:org,requestedAt:status.requested_at,scheduledFor:status.scheduled_for,canCancel:true})
  await expect(cancelWorkspaceClosure(actor)).resolves.toBeUndefined()
  expect(f.rpc.mock.calls).toEqual([['candidate_workspace_closure_status',{p_organization:org}],['candidate_request_workspace_closure',{p_organization:org}],['candidate_cancel_workspace_closure',{p_request:actor}]])
 })
 it('rejects closure responses for a different team',async()=>{
  const response={data:{...status,organization_id:'00000000-0000-4000-8000-000000000099'},error:null}
  f.rpc.mockResolvedValueOnce(response).mockResolvedValueOnce(response)
  await expect(getWorkspaceClosureStatus(org)).rejects.toThrow('申請狀態')
  await expect(requestWorkspaceClosure(org)).rejects.toThrow('申請狀態')
 })
 it('reports a prepared closure as non-cancellable',async()=>{
  f.rpc.mockResolvedValueOnce({data:{...status,can_cancel:false},error:null})
  await expect(getWorkspaceClosureStatus(org)).resolves.toMatchObject({canCancel:false})
  f.rpc.mockResolvedValueOnce({data:null,error:{code:'55000'}})
  await expect(cancelWorkspaceClosure(actor)).rejects.toThrow('無法取消')
 })
 it('fails closed for missing exports, malformed responses, invalid ids, and offline requests',async()=>{
  f.rpc.mockResolvedValueOnce({data:null,error:{code:'55000'}})
  await expect(requestWorkspaceClosure(org)).rejects.toThrow('匯出')
  f.rpc.mockResolvedValueOnce({data:{...status,request_id:'bad'},error:null})
  await expect(requestWorkspaceClosure(org)).rejects.toThrow('申請狀態')
  await expect(cancelWorkspaceClosure('bad')).rejects.toThrow()
  f.online=false;await expect(getWorkspaceClosureStatus(org)).rejects.toThrow()
  expect(f.rpc).toHaveBeenCalledTimes(2)
 })
})
