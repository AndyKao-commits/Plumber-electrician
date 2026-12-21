import {createCanonicalAuthAdapter} from './canonical-adapter.ts'
import {issueCanonicalWorkspaceSession as issue} from './canonical-issuer.ts'
const account='a1000000-0000-4000-8000-000000000001'
const source='a1000000-0000-4000-8000-000000000002'
const fresh='a1000000-0000-4000-8000-000000000003'
const org='a1000000-0000-4000-8000-000000000004'
const profile='a1000000-0000-4000-8000-000000000005'
const foreign='a1000000-0000-4000-8000-000000000006'
const base='https://auth-ci.example.invalid'
const anon='ci-anon-key',service='ci-service-key'
function assert(v:unknown){if(!v)throw Error('assertion failed')}
function token(sid:string,extra:Record<string,unknown>={}){
 const enc=(v:unknown)=>btoa(JSON.stringify(v)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_')
 return enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub:account,role:'authenticated',aal:'aal1',exp:Math.floor(Date.now()/1000)+3600,session_id:sid,...extra})+'.fake-signature'
}
const oldToken=token(source)
const newToken=token(fresh)
type Mode='ok'|'bad-source'|'target-denied'|'wrong-link'|'wrong-claims'|'bind-failed'|'mfa'|'expired'|'revoke-failed'
function fake(mode:Mode='ok'){
 const calls:string[]=[]
 const user={id:account,email:'ci@example.invalid',email_confirmed_at:'2026-12-01T00:00:00Z',app_metadata:{},user_metadata:{},aud:'authenticated',created_at:'2026-12-01T00:00:00Z',factors:mode==='mfa'?[{id:foreign,status:'verified'}]:[]}
 const json=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json'}})
 const fetchMock:typeof fetch=async (input,init)=>{
  const req=new Request(input,init),url=new URL(req.url)
  assert(url.origin===base)
  const path=url.pathname,auth=req.headers.get('authorization'),key=req.headers.get('apikey')
  calls.push(path)
  if(path==='/auth/v1/user'){
   assert(key===anon&&auth!==('Bearer '+service))
   if(mode==='bad-source'&&auth==='Bearer '+oldToken)return json({message:'invalid token'},401)
   return json(user)
  }
  if(path==='/rest/v1/rpc/candidate_resolve_workspace'){
   assert(auth==='Bearer '+service&&key===service)
   const body=await req.json();assert(body.p_account===account&&body.p_source_session===source&&body.p_org===org)
   return json(mode==='target-denied'?null:{profile_id:profile,organization_id:org})
  }
  if(path==='/auth/v1/admin/users/'+account){
   assert(key===service&&auth==='Bearer '+service);return json(user)
  }
  if(path==='/auth/v1/admin/generate_link'){
   assert(key===service&&auth==='Bearer '+service)
   const body=await req.json();assert(body.email===user.email&&body.type==='magiclink')
   return json({...user,id:mode==='wrong-link'?foreign:account,hashed_token:'one-time-ci-hash',action_link:'https://unused.invalid',verification_type:'magiclink'})
  }
  if(path==='/auth/v1/verify'){
   assert(key===anon&&auth==='Bearer '+anon)
   const body=await req.json();assert(body.token_hash==='one-time-ci-hash'&&body.type==='magiclink')
   return json({access_token:mode==='wrong-claims'?token(fresh,{sub:foreign}):mode==='expired'?token(fresh,{exp:1}):newToken,refresh_token:'fresh-refresh-ci',expires_in:3600,token_type:'bearer',user})
  }
  if(path==='/rest/v1/rpc/candidate_bind_workspace_session'){
   assert(key===service&&auth==='Bearer '+service)
   const body=await req.json()
   assert(body.p_account===account&&body.p_source_session===source&&body.p_session===fresh&&body.p_org===org)
   return mode==='bind-failed'||mode==='revoke-failed'?json({code:'42501',message:'denied'},403):json(profile)
  }
  if(path==='/auth/v1/logout'){
   assert(auth==='Bearer '+newToken&&url.searchParams.get('scope')==='local')
   return mode==='revoke-failed'?json({message:'logout failed'},500):new Response(null,{status:204})
  }
  throw Error('unexpected HTTP route '+path)
 }
 return {calls,adapter:createCanonicalAuthAdapter({url:base,anonKey:anon,serviceKey:service,fetch:fetchMock})}
}
Deno.test('SDK adapter verifies source and fresh tokens, consumes hash privately, binds before returning',async()=>{
 const {calls,adapter}=fake()
 const result=await issue(oldToken,org,adapter)
 assert(result?.accessToken===newToken&&result.refreshToken==='fresh-refresh-ci'&&result.profileId===profile)
 assert(calls.join(',')===['/auth/v1/user','/rest/v1/rpc/candidate_resolve_workspace','/auth/v1/admin/users/'+account,'/auth/v1/admin/generate_link','/auth/v1/verify','/auth/v1/user','/rest/v1/rpc/candidate_bind_workspace_session'].join(','))
 assert(Object.keys(result??{}).sort().join(',')==='accessToken,organizationId,profileId,refreshToken')
})
Deno.test('SDK adapter refuses invalid source, MFA, or denied target before link issuance',async()=>{
 for(const mode of ['bad-source','mfa','target-denied'] as const){
  const {calls,adapter}=fake(mode)
  assert(await issue(oldToken,org,adapter)===null&&!calls.includes('/auth/v1/admin/generate_link'))
 }
})
Deno.test('SDK adapter refuses wrong target link, mismatched verified JWT sub and expired claims',async()=>{
 for(const mode of ['wrong-link','wrong-claims','expired'] as const){
  const {calls,adapter}=fake(mode)
  assert(await issue(oldToken,org,adapter)===null&&!calls.includes('/rest/v1/rpc/candidate_bind_workspace_session'))
  if(mode==='wrong-link')assert(!calls.includes('/auth/v1/verify'))
 }
})
Deno.test('SDK adapter attempts local fresh-token revocation on binding failure, even when logout fails',async()=>{
 for(const mode of ['bind-failed','revoke-failed'] as const){
  const {calls,adapter}=fake(mode)
  assert(await issue(oldToken,org,adapter)===null&&calls.at(-1)==='/auth/v1/logout')
 }
})
