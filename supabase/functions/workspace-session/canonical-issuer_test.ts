import {issueCanonicalWorkspaceSession as issue} from './canonical-issuer.ts'
const accountId='a1000000-0000-4000-8000-000000000001'
const sessionId='a1000000-0000-4000-8000-000000000002'
const newSessionId='a1000000-0000-4000-8000-000000000003'
const organizationId='a1000000-0000-4000-8000-000000000004'
const profileId='a1000000-0000-4000-8000-000000000005'
const otherId='a1000000-0000-4000-8000-000000000006'
function assert(v:unknown) {if(!v) throw Error('assertion failed')}
function fixture(){
  const calls:string[]=[]
  const deps:Parameters<typeof issue>[2]={
    verify:async t=>{calls.push('verify:'+t);return {accountId,sessionId:t==='old'?sessionId:newSessionId,assurance:'aal1'}},
    resolve:async (s,o)=>{calls.push('resolve');assert(s.accountId===accountId&&o===organizationId);return {profileId,organizationId}},
    issueFresh:async id=>{calls.push('issue');assert(id===accountId);return {accessToken:'fresh',refreshToken:'refresh'}},
    bind:async (s,f,t)=>{calls.push('bind');assert(s.sessionId===sessionId&&f.sessionId===newSessionId&&t.organizationId===organizationId);return profileId},
    revokeFresh:async t=>{calls.push('revoke:'+t);assert(t==='fresh')},
  }
  return {deps,calls}
}
Deno.test('new session credentials are withheld until verified and bound',async()=>{
 const {deps,calls}=fixture()
 const result=await issue('old',organizationId,deps)
 assert(result?.accessToken==='fresh'&&result.refreshToken==='refresh'&&result.profileId===profileId)
 assert(calls.join(',')==='verify:old,resolve,issue,verify:fresh,bind')
})
Deno.test('invalid source and inaccessible or mismatched target never issue credentials',async()=>{
 for(const mode of ['source','denied','mismatch']){
  const {deps,calls}=fixture()
  if(mode==='source')deps.verify=async()=>null
  if(mode==='denied')deps.resolve=async()=>null
  if(mode==='mismatch')deps.resolve=async()=>({organizationId:otherId,profileId})
  assert(await issue('old',organizationId,deps)===null&&!calls.includes('issue'))
 }
})
Deno.test('reused session or wrong account never binds and never revokes existing sessions',async()=>{
 for(const mode of ['same','foreign','unverified']){
  const {deps,calls}=fixture()
  const original=deps.verify
  deps.verify=async t=>t==='old'?original(t):mode==='unverified'?null:mode==='same'?{accountId,sessionId,assurance:'aal1'}:{accountId:otherId,sessionId:newSessionId,assurance:'aal1'}
  assert(await issue('old',organizationId,deps)===null&&!calls.includes('bind')&&!calls.some(c=>c.startsWith('revoke')))
 }
})
Deno.test('bind rejection, mismatch, or exception denies token and locally revokes fresh session',async()=>{
 for(const mode of ['denied','mismatch','throw']){
  const {deps,calls}=fixture()
  deps.bind=async()=>{if(mode==='throw')throw Error('db failed');return mode==='denied'?null:otherId}
  assert(await issue('old',organizationId,deps)===null&&calls.at(-1)==='revoke:fresh')
 }
})
Deno.test('revocation failure still denies the fresh credentials',async()=>{
 const {deps}=fixture()
 deps.bind=async()=>null
 deps.revokeFresh=async()=>{throw Error('cleanup failed')}
 assert(await issue('old',organizationId,deps)===null)
})

Deno.test('ineligible fresh assurance is not bound; only independently verified fresh identity is revoked',async()=>{
 for(const mode of ['fresh','same','foreign','unverified'] as const){
  const {deps,calls}=fixture(),original=deps.verify
  deps.verify=async t=>t==='old'?original(t):{accountId,sessionId:newSessionId,assurance:'aal2'}
  deps.verifyIdentity=async()=>mode==='unverified'?null:{accountId:mode==='foreign'?otherId:accountId,sessionId:mode==='same'?sessionId:newSessionId,assurance:'aal2'}
  assert(await issue('old',organizationId,deps)===null&&!calls.includes('bind'))
  assert(calls.includes('revoke:fresh')===(mode==='fresh'))
 }
})
