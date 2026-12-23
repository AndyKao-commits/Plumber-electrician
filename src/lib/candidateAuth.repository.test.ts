import {beforeEach,describe,expect,it,vi} from 'vitest'
import {authRepos} from './repositories/auth'
const account='00000000-0000-4000-8000-000000000011',profile='00000000-0000-4000-8000-000000000012',org='00000000-0000-4000-8000-000000000013'
const f=vi.hoisted(()=>({getUser:vi.fn(),rpc:vi.fn(),select:vi.fn(),signOut:vi.fn(),signIn:vi.fn(),verifyMfa:vi.fn(),switchTeam:vi.fn(),candidate:true}))
vi.mock('./repositories/client',()=>({sb:()=>({auth:{getUser:f.getUser,signOut:f.signOut,signInWithPassword:f.signIn},rpc:f.rpc})}))
vi.mock('./candidateMfa',()=>({verifyCandidateLoginMfa:f.verifyMfa}))
vi.mock('./workspaceSession',()=>({switchFormalWorkspace:f.switchTeam}))
vi.mock('./supabaseConfig',()=>({isCanonicalWorkspaceCandidate:()=>f.candidate}))
vi.mock('./repositories/profileRows',()=>({selectProfileRow:f.select,mapUser:(row:unknown)=>row}))
beforeEach(()=>{
 vi.resetAllMocks();f.candidate=true
 f.getUser.mockResolvedValue({data:{user:{id:account,email:'fixture@example.invalid'}},error:null})
 f.rpc.mockResolvedValue({data:{account_id:account,profile_id:profile,organization_id:org},error:null})
 f.select.mockResolvedValue({data:{id:profile,organization_id:org,account_status:'active',must_change_password:false},error:null})
 f.signOut.mockResolvedValue({error:null})
 f.signIn.mockResolvedValue({data:{user:{id:account}},error:null})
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
 it('attempts a fresh fallback only after successful MFA and server discovery',async()=>{
  f.verifyMfa.mockResolvedValue('verified-factor')
  f.rpc.mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:org,error:null})
  f.switchTeam.mockRejectedValue(Error('switch refused'))
  await expect(authRepos.signIn('fixture@example.invalid','password',{code:'123456'})).rejects.toThrow('switch refused')
  expect(f.rpc).toHaveBeenLastCalledWith('candidate_login_fallback_target')
  expect(f.switchTeam).toHaveBeenCalledWith(org,{password:'password',totp:{factorId:'verified-factor',code:'123456'}},'/login')
  expect(f.signOut).toHaveBeenCalledWith({scope:'local'})
  expect(f.select).not.toHaveBeenCalled()
 })
 it.each([{data:null,error:null},{data:'invalid',error:null},{data:org,error:{message:'offline'}}])('refuses absent or untrusted fallback targets',async(result)=>{
  f.rpc.mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce(result)
  await expect(authRepos.signIn('fixture@example.invalid','password')).rejects.toThrow('尚未確認有效團隊身分')
  expect(f.switchTeam).not.toHaveBeenCalled()
  expect(f.signOut).toHaveBeenCalledWith({scope:'local'})
 })
 it('does not discover fallback after MFA failure or profile lookup error',async()=>{
  f.verifyMfa.mockRejectedValueOnce(Error('MFA failed'))
  await expect(authRepos.signIn('fixture@example.invalid','password')).rejects.toThrow('MFA failed')
  expect(f.rpc).not.toHaveBeenCalled()
  f.rpc.mockResolvedValueOnce({data:null,error:{message:'offline'}})
  await expect(authRepos.signIn('fixture@example.invalid','password')).rejects.toThrow()
  expect(f.rpc).not.toHaveBeenCalledWith('candidate_login_fallback_target')
  expect(f.switchTeam).not.toHaveBeenCalled()
 })
 it('redeems an invitation only after authentication and MFA, then requires fresh scope handoff',async()=>{
  vi.stubGlobal('window',new EventTarget())
  try {
   f.verifyMfa.mockResolvedValue('verified-factor')
   f.rpc.mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:{organization_id:org,profile_id:profile},error:null})
   f.switchTeam.mockRejectedValue(Error('switch refused'))
   await expect(authRepos.signIn('fixture@example.invalid','password',{code:'123456'},org)).rejects.toThrow('switch refused')
   expect(f.rpc).toHaveBeenLastCalledWith('candidate_rejoin_departed_workspace',{p_invite:org})
   expect(f.switchTeam).toHaveBeenCalledWith(org,{password:'password',totp:{factorId:'verified-factor',code:'123456'}},'/login')
   expect(f.signOut).toHaveBeenCalledWith({scope:'local'})
  } finally {vi.unstubAllGlobals()}
 })
 it('does not redeem when current membership exists, MFA fails, or invitation is invalid',async()=>{
  await expect(authRepos.signIn('fixture@example.invalid','password',undefined,org)).rejects.toThrow('已有團隊身分')
  f.verifyMfa.mockRejectedValueOnce(Error('MFA failed'))
  await expect(authRepos.signIn('fixture@example.invalid','password',undefined,org)).rejects.toThrow('MFA failed')
  f.rpc.mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:null,error:null})
  await expect(authRepos.signIn('fixture@example.invalid','password',undefined,'bad')).rejects.toThrow('有效邀請碼')
  expect(f.rpc).not.toHaveBeenCalledWith('candidate_rejoin_departed_workspace',expect.anything())
  expect(f.switchTeam).not.toHaveBeenCalled()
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
