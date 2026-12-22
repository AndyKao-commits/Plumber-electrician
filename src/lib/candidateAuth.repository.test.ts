import {beforeEach,describe,expect,it,vi} from 'vitest'
import {authRepos} from './repositories/auth'
const account='00000000-0000-4000-8000-000000000011',profile='00000000-0000-4000-8000-000000000012',org='00000000-0000-4000-8000-000000000013'
const f=vi.hoisted(()=>({getUser:vi.fn(),rpc:vi.fn(),select:vi.fn(),signOut:vi.fn(),candidate:true}))
vi.mock('./repositories/client',()=>({sb:()=>({auth:{getUser:f.getUser,signOut:f.signOut},rpc:f.rpc})}))
vi.mock('./supabaseConfig',()=>({isCanonicalWorkspaceCandidate:()=>f.candidate}))
vi.mock('./repositories/profileRows',()=>({selectProfileRow:f.select,mapUser:(row:unknown)=>row}))
beforeEach(()=>{
 vi.resetAllMocks();f.candidate=true
 f.getUser.mockResolvedValue({data:{user:{id:account,email:'fixture@example.invalid'}},error:null})
 f.rpc.mockResolvedValue({data:{account_id:account,profile_id:profile,organization_id:org},error:null})
 f.select.mockResolvedValue({data:{id:profile,organization_id:org,account_status:'active',must_change_password:false},error:null})
 f.signOut.mockResolvedValue({error:null})
})
describe('candidate application repository scope',()=>{
 it('selects business profile, not Auth root, without schema fallback',async()=>{
  await expect(authRepos.getCurrentUser()).resolves.toMatchObject({id:profile,organization_id:org})
  expect(f.select).toHaveBeenCalledWith(profile,true)
 })
 it('does not read root when scope missing or unavailable',async()=>{
  f.rpc.mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:null,error:null})
  await expect(authRepos.getCurrentUser()).resolves.toBeNull()
  f.rpc.mockResolvedValueOnce({data:null,error:{message:'unavailable'}})
  await expect(authRepos.getCurrentUser()).rejects.toThrow()
  expect(f.select).not.toHaveBeenCalled()
 })
 it('permits only a narrowly scoped pending-password bootstrap',async()=>{
  const pending={id:account,organization_id:org,name:'Pending',role:'boss',created_at:'2026-01-01',must_change_password:true}
  f.rpc.mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:pending,error:null})
  await expect(authRepos.getCurrentUser()).resolves.toMatchObject({id:account,must_change_password:true,finance_authorized:false})
  expect(f.rpc).toHaveBeenLastCalledWith('candidate_initial_password_status')
  expect(f.select).not.toHaveBeenCalled()
  f.rpc.mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:{...pending,id:profile},error:null})
  await expect(authRepos.getCurrentUser()).rejects.toThrow('首次登入身分不符')
  expect(f.select).not.toHaveBeenCalled()
 })
 it('rejects foreign account, inconsistent organization and unknown password state',async()=>{
  f.rpc.mockResolvedValueOnce({data:{account_id:profile,profile_id:profile,organization_id:org},error:null})
  await expect(authRepos.getCurrentUser()).rejects.toThrow()
  expect(f.select).not.toHaveBeenCalled()
  f.select.mockResolvedValueOnce({data:{id:profile,organization_id:account,account_status:'active',must_change_password:false},error:null})
  await expect(authRepos.getCurrentUser()).rejects.toThrow()
  f.select.mockResolvedValueOnce({data:{id:profile,organization_id:org,account_status:'active'},error:null})
  await expect(authRepos.getCurrentUser()).rejects.toThrow()
 })
 it('logs out only the active candidate session; legacy path unchanged',async()=>{
  await authRepos.signOut()
  expect(f.signOut).toHaveBeenLastCalledWith({scope:'local'})
  f.candidate=false
  await authRepos.signOut()
  expect(f.signOut).toHaveBeenLastCalledWith()
  await authRepos.getCurrentUser()
  expect(f.select).toHaveBeenLastCalledWith(account,false)
 })
})
