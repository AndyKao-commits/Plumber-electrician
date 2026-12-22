// Actual local GoTrue + PostgREST + verified application schema and candidate.
// No mock resolve/bind, no fabricated JWT, no hosted project, no secrets logged.
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {createCanonicalAuthAdapter} from './canonical-adapter.ts'
import {issueCanonicalWorkspaceSession as issue} from './canonical-issuer.ts'
import {totp} from './canonical-live-totp.ts'
import {verifyCanonicalLine} from './canonical-line_live.ts'
import {verifyCanonicalMedia} from './canonical-media_live.ts'
import {createCanonicalMemberHandler,deriveOpeningPassword} from '../admin-create-member/canonical-handler.ts'
import {createCanonicalSwitchHandler} from './canonical-http.ts'
import {canonicalRuntimeReady} from '../_shared/workspace-runtime.ts'
import {adoptCandidateWorkspace,readCandidateWorkspace} from '../../../src/lib/candidateWorkspaceSession.ts'

function check(value:unknown,label:string):asserts value {if(!value)throw Error(label)}
const url=Deno.env.get('AUTH_CI_URL')??'', anonKey=Deno.env.get('AUTH_CI_ANON')??'', serviceKey=Deno.env.get('AUTH_CI_SERVICE')??''
check(Deno.env.get('GITHUB_ACTIONS')==='true'&&url==='http://127.0.0.1:54321'&&anonKey&&serviceKey,'disposable local stack only')
const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}
const admin=createClient(url,serviceKey,options)
const client=()=>createClient(url,anonKey,options)
const scoped=(token:string)=>createClient(url,anonKey,{...options,global:{headers:{Authorization:'Bearer '+token}}})
const password='Ci-only-'+crypto.randomUUID()+'!'
const A=crypto.randomUUID(),B=crypto.randomUUID(),C=crypto.randomUUID()
const siteA=crypto.randomUUID(),siteB=crypto.randomUUID(),siteC=crypto.randomUUID()

async function account(org:string,name:string){
 const email='canonical-'+crypto.randomUUID()+'@example.invalid'
 const {data,error}=await admin.auth.admin.createUser({email,password,email_confirm:true})
 check(!error&&data.user,'synthetic Auth creation')
 const id=data.user.id
 const result=await admin.from('profiles').insert({id,organization_id:org,name,role:'boss',access_template:'owner',account_status:'active',must_change_password:false})
 check(!result.error,'synthetic profile insert: '+(result.error?.code??''))
 const c=client()
 const signed=await c.auth.signInWithPassword({email,password})
 check(!signed.error&&signed.data.session,'real password sign-in')
 return {id,c,session:signed.data.session}
}

async function assertScope(token:string,org:string|null,role:string|null,site:string|null){
 const c=scoped(token)
 const r=await c.rpc('current_user_org_id'), rr=await c.rpc('current_user_role')
 check(!r.error&&r.data===org,'RPC active organization: '+(r.error?.code??'unexpected value'))
 check(!rr.error&&rr.data===role,'RPC role: '+(rr.error?.code??'unexpected value'))
 const rows=await c.from('sites').select('id,organization_id')
 check(!rows.error&&Array.isArray(rows.data),'read site RLS')
 check(site?rows.data.length===1&&rows.data[0].id===site&&rows.data[0].organization_id===org:rows.data.length===0,'site scope leak or missing row')
 return c
}

Deno.test('real Auth session binding, business RLS, member revocation and independent refresh',async()=>{
 // The pre-existing organizations table can be visible before NOTIFY reloads
 // the newly installed candidate RPC. Poll that exact contract, only for a
 // missing/schema-cache error, in this disposable integration test. No runtime
 // retry, alternate contract, or permission bypass.
 let ready=false
 for(let i=0;i<60;i++){
  const marker=await admin.rpc('candidate_runtime_contract')
  if(!marker.error){
   check(await canonicalRuntimeReady(()=>Promise.resolve(marker)),'candidate DB marker mismatch')
   ready=true;break
  }
  check(['PGRST202','PGRST002'].includes(marker.error.code),'candidate DB marker error: '+marker.error.code)
  await new Promise(r=>setTimeout(r,500))
 }
 check(ready,'PostgREST candidate contract not visible after schema reload')
 const organizations=await admin.from('organizations').select('id').limit(1)
 check(!organizations.error,'PostgREST organizations not visible')
 check(!await canonicalRuntimeReady(()=>client().rpc('candidate_runtime_contract')),'anonymous runtime marker exposed')
 const seeded=await admin.from('organizations').insert([{id:A,name:'CI A'},{id:B,name:'CI B'},{id:C,name:'CI C'}])
 check(!seeded.error,'organizations seed')
 const alice=await account(A,'CI A owner')
 const bob=await account(B,'CI B owner')
 const sites=await admin.from('sites').insert([{id:siteA,organization_id:A,name:'CI A site'},{id:siteB,organization_id:B,name:'CI B site'},{id:siteC,organization_id:C,name:'CI C site'}])
 check(!sites.error,'site seed')
 const adapter=createCanonicalAuthAdapter({url,anonKey,serviceKey,reauthPassword:password})
 const original=await adapter.verify(alice.session.access_token)
 check((await admin.rpc('workspace_switch_target',{p_source:alice.id,p_organization_id:null})).error,'legacy switch service still available')
 check((await admin.rpc('workspace_prepare_actor',{p_source:alice.id,p_invite:null,p_name:'CI legacy'})).error,'legacy actor creation still available')
 check(original?.accountId===alice.id,'source token identity')
 const a=await assertScope(alice.session.access_token,A,'boss',siteA)
 const b=await assertScope(bob.session.access_token,B,'boss',siteB)
 const invitation=await b.rpc('workspace_create_invite',{p_role:'member'})
 check(!invitation.error&&typeof invitation.data?.code==='string','real B owner invite')
 const joinArgs={p_invite:invitation.data.code,p_name:null}
 check((await client().rpc('candidate_provision_my_workspace',joinArgs)).error,'anonymous join accepted')
 check((await a.rpc('candidate_provision_workspace',{p_account:alice.id,p_session:original.sessionId,...joinArgs})).error,'browser service provision accepted')
 check((await a.rpc('candidate_provision_my_workspace',{...joinArgs,p_name:'ambiguous'})).error,'ambiguous provision action accepted')
 const provision=await a.rpc('candidate_provision_my_workspace',joinArgs)
 check(!provision.error&&provision.data?.organization_id===B&&typeof provision.data.profile_id==='string','real candidate provision: '+(provision.error?.code??''))
 const bProfile=provision.data.profile_id
 check(bProfile!==alice.id,'team profile distinct from Auth identity')
 const again=await a.rpc('candidate_provision_my_workspace',joinArgs)
 check(again.error,'consumed invitation reused')
 const secondInvite=await b.rpc('workspace_create_invite',{p_role:'admin'})
 check(!secondInvite.error,'second invitation issue failed')
 check((await a.rpc('candidate_provision_my_workspace',{p_invite:secondInvite.data.code,p_name:null})).error?.code==='23505','second joined team accepted')
 check((await a.rpc('candidate_provision_my_workspace',{p_invite:null,p_name:'Second owned team'})).error?.code==='23505','second owned team accepted')
 const users=await admin.auth.admin.listUsers()
 check(!users.error&&users.data.users.length===2&&!users.data.users.some(u=>u.id===bProfile),'unexpected extra Auth user')
 const unauthorized=await issue(alice.session.access_token,C,adapter)
 check(unauthorized===null,'unrelated workspace accepted')
 const wrong=await issue(alice.session.access_token,B,createCanonicalAuthAdapter({url,anonKey,serviceKey,reauthPassword:password+'wrong'}))
 check(wrong===null,'wrong password accepted by real pipeline')
 // Real HTTP boundary and browser handoff module, using the real JS SDK
 // and separate per-tab storage. The test never contacts any hosted site.
 const allowedOrigin='http://127.0.0.1:18080'
 const server=Deno.serve({hostname:'127.0.0.1',port:18080,onListen:()=>{}},
  createCanonicalSwitchHandler({url,anonKey,serviceKey,allowedOrigin}))
 const request=async(token:string,body:unknown,origin=allowedOrigin)=>fetch(allowedOrigin,{
  method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)
 })
 const browserStorage=new Map<string,string>()
 const storage={getItem:(k:string)=>browserStorage.get(k)??null,setItem:(k:string,v:string)=>{browserStorage.set(k,v)},removeItem:(k:string)=>{browserStorage.delete(k)}}
 const key='ci-candidate-'+crypto.randomUUID()
 const browserClient=()=>createClient(url,anonKey,{auth:{storage,storageKey:key,persistSession:true,autoRefreshToken:false,detectSessionInUrl:false}})
 let selected=false
 const next=browserClient()
 let switched:{profileId:string;organizationId:string;accessToken:string;refreshToken:string}
 try{
  const body={action:'switch',organizationId:B,password}
  for(const [input,origin,expected] of [
   [{...body,actor_id:alice.id},allowedOrigin,400],
   [body,'http://foreign.invalid',403],
   [{...body,organizationId:C},allowedOrigin,403],
   [{...body,password:password+'wrong'},allowedOrigin,403],
   [{...body,totp:{factorId:alice.id,code:'invalid'}},allowedOrigin,400],
  ] as const){
   const response=await request(alice.session.access_token,input,origin)
   check(response.status===expected&&response.headers.get('cache-control')==='no-store','HTTP denial or cache protection failed')
   const denied=await response.json()
   check(typeof denied.error==='string'&&!denied.accessToken&&!denied.refreshToken,'HTTP denial leaked credentials')
  }
  const missingAuth=await fetch(allowedOrigin,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  check(missingAuth.status===401,'missing bearer accepted')
  await missingAuth.body?.cancel()
  const context=await readCandidateWorkspace(alice.c)
  check(context?.profileId===alice.id&&context.organizationId===A,'original candidate context')
  const result=await adoptCandidateWorkspace({source:alice.c,organizationId:B,reauth:{password},
   async request(token,body){
    const response=await request(token,body)
    check(response.ok&&response.headers.get('cache-control')==='no-store','real switch response')
    return response.json()
   },
   createNext:()=>next,assertConnected:()=>{},commit(scope){check(scope.profileId===bProfile&&scope.accountId===alice.id&&scope.organizationId===B,'wrong committed context');selected=true},
   discard(){browserStorage.clear()},
  })
  check(selected&&result.organizationId===B,'front-end handoff was not committed')
  const reloaded=browserClient()
  const persisted=await reloaded.auth.getSession()
  check(!persisted.error&&persisted.data.session,'tab-local session did not survive client reload')
  const reloadedScope=await readCandidateWorkspace(reloaded)
  check(reloadedScope?.profileId===bProfile&&reloadedScope.organizationId===B,'reloaded browser scope mismatch')
  const originalScope=await readCandidateWorkspace(alice.c)
  check(originalScope?.profileId===alice.id&&originalScope.organizationId===A,'original browser session was changed')
  switched={profileId:result.profileId,organizationId:result.organizationId,accessToken:persisted.data.session.access_token,refreshToken:persisted.data.session.refresh_token}
  await reloaded.auth.stopAutoRefresh()
 }finally{
  await next.auth.stopAutoRefresh()
  await server.shutdown()
 }
 check(switched.profileId===bProfile&&switched.organizationId===B,'real Auth/DB switch failed')
 const fresh=await adapter.verify(switched.accessToken)
 check(fresh?.accountId===alice.id&&fresh.sessionId!==original.sessionId,'not independent session')
 const [worker]=await Promise.all([assertScope(switched.accessToken,B,'member',siteB),assertScope(alice.session.access_token,A,'boss',siteA)])
 check((await worker.rpc('workspace_create_invite',{p_role:'admin'})).error,'secondary worker inherited original owner invite rights')
 const forbiddenBind=await worker.rpc('candidate_bind_workspace_session',{p_account:alice.id,p_source_session:original.sessionId,p_session:fresh.sessionId,p_org:A})
 check(forbiddenBind.error,'client could rebind session')
 const reused=await admin.rpc('candidate_bind_workspace_session',{p_account:alice.id,p_source_session:original.sessionId,p_session:fresh.sessionId,p_org:A})
 check(reused.error,'service attempted rebind of immutable scope succeeded')
 const foreign=await worker.from('sites').update({name:'must not change'}).eq('id',siteA).select('id')
 check(!foreign.error&&foreign.data.length===0,'cross-team write succeeded')
 const expense={organization_id:B,site_id:siteB,item:'CI material',amount:100,status:'pending_review',reported_by:bProfile,reported_by_name:'CI A owner'}
 const spoof=await worker.from('expense_reports').insert({...expense,reported_by:alice.id})
 check(spoof.error,'root actor spoof accepted')
 const inserted=await worker.from('expense_reports').insert(expense).select('id').single()
 check(!inserted.error&&inserted.data?.id,'secondary team expense failed: '+(inserted.error?.code??''))
 const expenseId=inserted.data.id
 const audit=await b.from('audit_logs').select('actor_id,organization_id').eq('action','expense.create').eq('target_id',expenseId).single()
 check(!audit.error&&audit.data.actor_id===bProfile&&audit.data.organization_id===B,'audit attributed to wrong actor')
 const hidden=await a.from('expense_reports').select('id').eq('id',expenseId)
 check(!hidden.error&&hidden.data.length===0,'A owner accessed B expense')
 const line=await verifyCanonicalLine(admin,a,worker,b,{account:alice.id,other:bob.id,actorB:bProfile,orgA:A,orgB:B,orgC:C,siteA,siteB})
 await verifyCanonicalMedia({url,anonKey,serviceKey},{aToken:alice.session.access_token,bToken:switched.accessToken,accountId:alice.id,sessionId:fresh.sessionId,bProfile,orgA:A,orgB:B,siteA,siteB})
 // Owner-only new account opening against real GoTrue and PostgREST.
 const openMember=createCanonicalMemberHandler({url,anonKey,serviceKey,allowedOrigin})
 const login='ci'+crypto.randomUUID().replace(/-/g,'').slice(0,20)
 const memberBody={name:'CI new member',account:login,openingId:crypto.randomUUID(),expectedOrganizationId:B,expectedProfileId:bob.id}
 const open=(token:string,body:unknown=memberBody,origin=allowedOrigin)=>openMember(new Request(allowedOrigin,{
  method:'POST',headers:{Authorization:'Bearer '+token,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)
 }))
 check((await open('',memberBody)).status===401,'anonymous member opening accepted')
 check((await open(bob.session.access_token,memberBody,'https://foreign.invalid')).status===403,'foreign origin accepted')
 check((await open(switched.accessToken,{...memberBody,expectedProfileId:bProfile})).status===403,'B worker inherited A owner opening rights')
 check((await open(bob.session.access_token,{...memberBody,expectedOrganizationId:A})).status===409,'mismatched team opening accepted')
 check((await open(bob.session.access_token,{...memberBody,role:'boss'})).status===400,'client role escalation accepted')
 check((await admin.auth.admin.listUsers()).data.users.length===2,'rejected request created an Auth user')
 const opened=await open(bob.session.access_token)
 check(opened.status===200&&opened.headers.get('Cache-Control')==='no-store','owner account opening failed: '+opened.status)
 const openedBody=await opened.json()
 check(openedBody.user.organization_id===B&&openedBody.user.role==='employee'&&openedBody.user.must_change_password===true&&
  typeof openedBody.temporaryPassword==='string'&&openedBody.temporaryPassword!==login,'unsafe account opening result')
 const newId=openedBody.user.id
 check((await open(bob.session.access_token)).status===409,'duplicate Auth account opening accepted')
 const newUsers=await admin.auth.admin.listUsers()
 check(!newUsers.error&&newUsers.data.users.length===3&&newUsers.data.users.some(u=>u.id===newId),'one account expected')
 const createAudit=await b.from('audit_logs').select('actor_id,organization_id,after_json').eq('action','account.create').eq('target_id',newId).single()
 check(!createAudit.error&&createAudit.data.actor_id===bob.id&&createAudit.data.organization_id===B&&
  !JSON.stringify(createAudit.data).includes(openedBody.temporaryPassword),'wrong account opening audit scope or secret')
 const hiddenMember=await a.from('profiles').select('id').eq('id',newId)
 check(!hiddenMember.error&&hiddenMember.data.length===0,'foreign owner can read newly opened member')
 const newLogin=await client().auth.signInWithPassword({email:login+'@login.eg.local',password:openedBody.temporaryPassword})
 check(!newLogin.error&&newLogin.data.session,'new account cannot sign in with temporary password')
 const pendingMember=scoped(newLogin.data.session.access_token)
 const pendingStatus=await pendingMember.rpc('candidate_initial_password_status')
 check(!pendingStatus.error&&pendingStatus.data?.id===newId,'new account did not enter first-password restriction')
 const pendingScope=await pendingMember.rpc('candidate_current_workspace')
 check(!pendingScope.error&&pendingScope.data===null,'new account obtained business scope before changing password')
 const direct=await b.rpc('candidate_register_new_member',{
  p_account:bob.id,p_session:original.sessionId,p_aal:'aal1',p_actor:bob.id,p_org:B,p_new:newId,
  p_request:crypto.randomUUID(),p_login:login,p_name:'CI new member',p_phone:null})
 check(direct.error,'browser could invoke service-only new member registration')
 // Lost response after an already committed opening: same request, same
 // original password, no global reset and no second Auth user.
 check((await open(bob.session.access_token,{...memberBody,recover:true,openingId:crypto.randomUUID()})).status===409,'wrong recovery ID accepted')
 const confirmed=await open(bob.session.access_token,{...memberBody,recover:true})
 check(confirmed.status===200,'committed opening could not be confirmed')
 const confirmedBody=await confirmed.json()
 check(confirmedBody.user.id===newId&&confirmedBody.temporaryPassword===openedBody.temporaryPassword,'confirmation returned another identity/password')
 // Seed the real Auth-only partial result (failure point before registration).
 const orphanLogin='ci'+crypto.randomUUID().replace(/-/g,'').slice(0,20)
 const orphanBody={...memberBody,account:orphanLogin,openingId:crypto.randomUUID(),name:'CI interrupted opening',recover:true}
 const originalPassword=await deriveOpeningPassword(serviceKey,B,orphanLogin,orphanBody.openingId)
 const orphan=await admin.auth.admin.createUser({email:orphanLogin+'@login.eg.local',password:originalPassword,email_confirm:true,
  app_metadata:{workspace_member_creation_id:orphanBody.openingId,workspace_member_creation_org:B},user_metadata:{name:orphanBody.name,login_id:orphanLogin}})
 check(!orphan.error&&orphan.data.user,'partial Auth creation fixture failed')
 check((await open(alice.session.access_token,{...orphanBody,expectedOrganizationId:A,expectedProfileId:alice.id})).status===409,'foreign owner recovered orphan')
 check((await open(switched.accessToken,{...orphanBody,expectedProfileId:bProfile})).status===403,'worker recovered orphan')
 const recovered=await open(bob.session.access_token,orphanBody)
 check(recovered.status===200,'orphan registration recovery failed: '+recovered.status)
 const recoveredBody=await recovered.json()
 check(recoveredBody.user.id===orphan.data.user.id&&recoveredBody.temporaryPassword===originalPassword&&recoveredBody.user.organization_id===B,
  'recovery changed Auth identity/password or team')
 const usersAfterRecovery=await admin.auth.admin.listUsers()
 check(!usersAfterRecovery.error&&usersAfterRecovery.data.users.length===4,'recovery created an additional Auth user')
 const recoveryAudit=await b.from('audit_logs').select('actor_id,organization_id').eq('action','account.create').eq('target_id',orphan.data.user.id).single()
 check(!recoveryAudit.error&&recoveryAudit.data.actor_id===bob.id&&recoveryAudit.data.organization_id===B,'recovery audit wrong')
 const noStatus=await b.rpc('candidate_member_opening_status',{p_account:bob.id,p_session:original.sessionId,p_aal:'aal1',p_actor:bob.id,p_org:B,p_request:orphanBody.openingId,p_login:orphanLogin,p_name:orphanBody.name})
 check(noStatus.error,'browser could invoke service-only opening lookup')
 const refreshed=await client().auth.refreshSession({refresh_token:switched.refreshToken})
 check(!refreshed.error&&refreshed.data.session,'refresh of B session failed')
 const updated=refreshed.data.session
 const verified=await adapter.verify(updated.access_token)
 check(verified?.sessionId===fresh.sessionId,'refresh changed scope key')
 await assertScope(updated.access_token,B,'member',siteB)
 // Owner disables only the second team profile. Existing signed JWT must lose
 // business access without disabling the independent original-team session.
 const statusArgs={p_target:bProfile,p_status:'disabled'}
 check((await b.from('profiles').update({account_status:'disabled'}).eq('id',bProfile)).error,'legacy direct status mutation accepted')
 check((await worker.rpc('candidate_set_member_status',statusArgs)).error,'worker status mutation accepted')
 check((await a.rpc('candidate_set_member_status',statusArgs)).error,'foreign owner status mutation accepted')
 check((await b.rpc('candidate_set_member_status',{p_target:bob.id,p_status:'disabled'})).error,'self suspension accepted')
 check((await b.rpc('admin_purge_member_profile',{p_target_id:bProfile,p_confirm_name:'CI A owner'})).error,'legacy purge accepted')
 const disabled=await b.rpc('candidate_set_member_status',statusArgs)
 check(!disabled.error&&disabled.data?.id===bProfile&&disabled.data.account_status==='disabled','B owner disable failed')
 const statusAudit=await b.from('audit_logs').select('actor_id,organization_id').eq('action','permission.update').eq('target_id',bProfile).single()
 check(!statusAudit.error&&statusAudit.data.actor_id===bob.id&&statusAudit.data.organization_id===B,'status audit scope incorrect')
 await line.assertRevoked()
 await assertScope(updated.access_token,null,null,null)
 await assertScope(alice.session.access_token,A,'boss',siteA)
 const reactivated=await b.rpc('candidate_set_member_status',{p_target:bProfile,p_status:'active'})
 check(!reactivated.error&&reactivated.data?.id===bProfile&&reactivated.data.account_status==='active','B owner reactivate failed')
 await assertScope(updated.access_token,B,'member',siteB)
 await adapter.revokeFresh(updated.access_token)
 const revoked=await client().auth.refreshSession({refresh_token:updated.refresh_token})
 check(revoked.error,'revoked refresh token accepted')
 // PostgREST still verifies JWT signatures until expiration; the DB candidate
 // must independently reject a revoked auth.sessions key.
 await assertScope(updated.access_token,null,null,null)
 const keep=await alice.c.auth.refreshSession({refresh_token:alice.session.refresh_token})
 check(!keep.error&&keep.data.session,'original scope refresh failed after B revoke')
 await assertScope(keep.data.session.access_token,A,'boss',siteA)
 // Real verified factor must deny AAL1 access at the DB even without
 // calling the candidate adapter. An upgraded AAL2 JWT survives that gate.
 const originalAal1=keep.data.session.access_token
 const {data:factor,error:enrollError}=await alice.c.auth.mfa.enroll({factorType:'totp',friendlyName:'CI DB TOTP'})
 check(!enrollError&&factor?.totp?.secret,'real DB MFA enrollment')
 const remaining=30000-Date.now()%30000
 if(remaining<1500)await new Promise(r=>setTimeout(r,remaining+100))
 const {data:upgraded,error:upgradeError}=await alice.c.auth.mfa.challengeAndVerify({factorId:factor.id,code:await totp(factor.totp.secret)})
 check(!upgradeError&&upgraded?.access_token,'real DB MFA upgrade')
 await assertScope(originalAal1,null,null,null)
 await assertScope(upgraded.access_token,A,'boss',siteA)
 // A signed AAL1 session minted by password after MFA cannot access a
 // team or bind via the service-only RPC. Do not depend on Edge checks.
 const {data:userData,error:userError}=await admin.auth.admin.getUserById(alice.id)
 check(!userError&&userData.user?.email,'synthetic email lookup')
 const lower=await client().auth.signInWithPassword({email:userData.user.email,password})
 check(!lower.error&&lower.data.session,'real post-MFA password sign-in')
 await assertScope(lower.data.session.access_token,null,null,null)
 const lowerLine=scoped(lower.data.session.access_token)
 const lowerLineStart=await lowerLine.rpc('candidate_line_binding_start')
 const lowerLineUnlink=await lowerLine.rpc('candidate_line_binding_unlink')
 check(!!lowerLineStart.error&&!lowerLineUnlink.error&&lowerLineUnlink.data===false,'AAL1 LINE binding mutation accepted')
 const strongerLineStart=await scoped(upgraded.access_token).rpc('candidate_line_binding_start')
 check(!strongerLineStart.error&&typeof strongerLineStart.data?.code==='string','AAL2 LINE binding start denied')
 const cancelLineStart=await scoped(upgraded.access_token).rpc('candidate_line_binding_unlink')
 check(!cancelLineStart.error&&cancelLineStart.data===true,'AAL2 pending LINE binding cancellation denied')

 function sid(token:string):string{
  const base=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')
  return JSON.parse(atob(base.padEnd(Math.ceil(base.length/4)*4,'='))).session_id
 }
 const refused=await admin.rpc('candidate_bind_workspace_session',{p_account:alice.id,p_source_session:sid(upgraded.access_token),p_session:sid(lower.data.session.access_token),p_org:B})
 check(refused.error,'real service RPC downgraded MFA')
 await adapter.revokeFresh(lower.data.session.access_token)
 // Positive candidate path: a fresh password session must complete its own
 // TOTP challenge before B's scope is bound. Use a new time window so the
 // test does not depend on whether Auth permits reuse of the previous OTP.
 // Make the rejected code deterministically different from the current OTP.
 const actual=await totp(factor.totp.secret)
 const incorrect=actual==='000000'?'000001':'000000'
 const wrongMfa=createCanonicalAuthAdapter({url,anonKey,serviceKey,reauthPassword:password,reauthTotp:{factorId:factor.id,code:incorrect}})
 check(await issue(upgraded.access_token,B,wrongMfa)===null,'incorrect TOTP was accepted')
 check(await wrongMfa.verify(originalAal1)===null,'old AAL1 admitted to TOTP reauth path')
 await new Promise(r=>setTimeout(r,30000-Date.now()%30000+150))
 const mfaAdapter=createCanonicalAuthAdapter({url,anonKey,serviceKey,reauthPassword:password,reauthTotp:{factorId:factor.id,code:await totp(factor.totp.secret)}})
 const mfaSwitch=await issue(upgraded.access_token,B,mfaAdapter)
 check(mfaSwitch&&mfaSwitch.profileId===bProfile&&mfaSwitch.organizationId===B,'verified AAL2 team switch failed')
 const mfaPrincipal=await mfaAdapter.verify(mfaSwitch.accessToken)
 check(mfaPrincipal?.assurance==='aal2'&&mfaPrincipal.accountId===alice.id&&mfaPrincipal.sessionId!==sid(upgraded.access_token),'fresh switch assurance or identity mismatch')
 await Promise.all([assertScope(mfaSwitch.accessToken,B,'member',siteB),assertScope(upgraded.access_token,A,'boss',siteA)])
 const mfaRefresh=await client().auth.refreshSession({refresh_token:mfaSwitch.refreshToken})
 check(!mfaRefresh.error&&mfaRefresh.data.session,'MFA team refresh denied')
 await assertScope(mfaRefresh.data.session.access_token,B,'member',siteB)
 await mfaAdapter.revokeFresh(mfaRefresh.data.session.access_token)
 await assertScope(mfaRefresh.data.session.access_token,null,null,null)
 await assertScope(upgraded.access_token,A,'boss',siteA)
 // No production cleanup operation: workflow always destroys the entire stack.
})
