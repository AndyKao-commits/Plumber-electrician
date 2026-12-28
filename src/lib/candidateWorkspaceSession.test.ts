import {describe,expect,it,vi} from 'vitest'
import {adoptCandidateWorkspace} from './candidateWorkspaceSession'
const account='00000000-0000-4000-8000-000000000001',profile='00000000-0000-4000-8000-000000000002',org='00000000-0000-4000-8000-000000000003',other='00000000-0000-4000-8000-000000000004'
const sid='00000000-0000-4000-8000-000000000005',fresh='00000000-0000-4000-8000-000000000006'
const token=(sub:string,session:string,aal='aal1')=>'header.'+btoa(JSON.stringify({sub,session_id:session,aal,role:'authenticated'})).replace(/=/g,'')+'.signature'
function fixture(){
 const old=token(account,sid),nextToken=token(account,fresh)
 const result={profileId:profile,organizationId:org,accessToken:nextToken,refreshToken:'fresh-refresh'}
 const source={auth:{getSession:vi.fn(async()=>({data:{session:{access_token:old}},error:null})),getUser:vi.fn(async(_token:string)=>({data:{user:{id:account}},error:null})),setSession:vi.fn(),signOut:vi.fn(),stopAutoRefresh:vi.fn()},rpc:vi.fn()}
 const next={auth:{getSession:vi.fn(),getUser:vi.fn(async(_token:string)=>({data:{user:{id:account}},error:null})),setSession:vi.fn(async(tokens:{access_token:string;refresh_token:string})=>({data:{session:tokens},error:null})),signOut:vi.fn(async()=>({error:null})),stopAutoRefresh:vi.fn()},rpc:vi.fn(async()=>({data:{account_id:account,profile_id:profile,organization_id:org},error:null}))}
 const options={source,organizationId:org,reauth:{password:'synthetic-password'},request:vi.fn(async()=>result),createNext:vi.fn(()=>next),assertConnected:vi.fn(),commit:vi.fn(),discard:vi.fn()}
 return {options,source,next,result,old}
}
describe('candidate browser handoff, isolated unit fixtures',()=>{
 it('commits only verified independently scoped session, never changes/revokes source',async()=>{
  const {options,source,next,old,result}=fixture()
  await expect(adoptCandidateWorkspace(options)).resolves.toEqual({accountId:account,profileId:profile,organizationId:org})
  expect(options.request).toHaveBeenCalledWith(old,{action:'switch',organizationId:org,password:'synthetic-password'})
  expect(next.auth.getUser).toHaveBeenCalledWith(result.accessToken)
  expect(next.rpc).toHaveBeenCalledWith('candidate_current_workspace')
  expect(options.commit).toHaveBeenCalledOnce()
  expect(source.auth.setSession).not.toHaveBeenCalled()
  expect(source.auth.signOut).not.toHaveBeenCalled()
 })
 it('rejects reused session, foreign account, and assurance downgrade before session adoption',async()=>{
  for(const mode of ['reuse','foreign','assurance'] as const){
   const {options,next,result,source}=fixture()
   result.accessToken=mode==='reuse'?token(account,sid,'aal2'):mode==='foreign'?token(other,fresh):token(account,fresh,'aal2')
   if(mode==='foreign')next.auth.getUser.mockResolvedValue({data:{user:{id:other}},error:null})
   await expect(adoptCandidateWorkspace(options)).rejects.toThrow()
   expect(next.auth.setSession).not.toHaveBeenCalled()
   expect(next.auth.signOut).not.toHaveBeenCalled()
   expect(source.auth.signOut).not.toHaveBeenCalled()
   expect(options.commit).not.toHaveBeenCalled()
   expect(options.discard).toHaveBeenCalledOnce()
  }
 })
 it('revokes only adopted fresh session when the authoritative team context differs',async()=>{
  const {options,next,source}=fixture()
  next.rpc.mockResolvedValue({data:{account_id:account,profile_id:other,organization_id:org},error:null})
  await expect(adoptCandidateWorkspace(options)).rejects.toThrow(/業務身分/)
  expect(next.auth.signOut).toHaveBeenCalledWith({scope:'local'})
  expect(source.auth.signOut).not.toHaveBeenCalled()
  expect(options.commit).not.toHaveBeenCalled()
  expect(options.discard).toHaveBeenCalledOnce()
 })
 it('does not replay or commit after interruption during verification',async()=>{
  const {options,next,source}=fixture()
  next.rpc.mockImplementation(async()=>{options.assertConnected.mockImplementation(()=>{throw Error('offline')});return {data:{account_id:account,profile_id:profile,organization_id:org},error:null}})
  await expect(adoptCandidateWorkspace(options)).rejects.toThrow('offline')
  expect(options.request).toHaveBeenCalledOnce()
  expect(options.commit).not.toHaveBeenCalled()
  expect(next.auth.signOut).toHaveBeenCalledOnce()
  expect(source.auth.signOut).not.toHaveBeenCalled()
 })
 it('does not construct a tab client for a mismatched target',async()=>{
  const {options,result}=fixture()
  result.organizationId=other
  await expect(adoptCandidateWorkspace(options)).rejects.toThrow()
  expect(options.createNext).not.toHaveBeenCalled()
  expect(options.commit).not.toHaveBeenCalled()
 })
})
