// Real Auth API integration; only a disposable runner's private local stack.
// Business DB/RPC authorization is exercised separately by Database Check.
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {createCanonicalAuthAdapter} from './canonical-adapter.ts'
import {issueCanonicalWorkspaceSession as issue} from './canonical-issuer.ts'

function check(value:unknown,label:string):asserts value {
 if(!value)throw Error(label)
}
const url=Deno.env.get('AUTH_CI_URL')??''
const anonKey=Deno.env.get('AUTH_CI_ANON')??''
const serviceKey=Deno.env.get('AUTH_CI_SERVICE')??''
check(Deno.env.get('GITHUB_ACTIONS')==='true'&&url==='http://127.0.0.1:54321'&&anonKey&&serviceKey,'disposable loopback Auth CI only')
const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}
const admin=createClient(url,serviceKey,options)
const client=()=>createClient(url,anonKey,options)
const org='a1000000-0000-4000-8000-000000000004'
const profile='a1000000-0000-4000-8000-000000000005'
const password='Ci-only-'+crypto.randomUUID()+'!'

Deno.test('real local Auth: same account, independent sessions, refresh, revoke and no account creation',async t=>{
 const email='candidate-'+crypto.randomUUID()+'@example.invalid'
 const {data:created,error:createError}=await admin.auth.admin.createUser({email,password,email_confirm:true})
 check(!createError&&created.user,'create synthetic account')
 const account=created.user.id
 const initial=client()
 const {data:signed,error:signError}=await initial.auth.signInWithPassword({email,password})
 check(!signError&&signed.session,'synthetic sign-in failed: '+(signError?.code??signError?.status??'no session'))
 const old=signed.session
 const adapter=createCanonicalAuthAdapter({url,anonKey,serviceKey,reauthPassword:password})
 const source=await adapter.verify(old.access_token)
 check(source?.accountId===account,'verify original Auth session')
 const {data:usersBefore,error:beforeError}=await admin.auth.admin.listUsers()
 check(!beforeError&&usersBefore.users.length===1,'fresh stack contains only synthetic account')
 try {
  await t.step('public signup disabled while existing accounts can sign in',async()=>{
   const {error}=await client().auth.signUp({email:'uninvited-'+crypto.randomUUID()+'@example.invalid',password})
   check(error,'public signup unexpectedly accepted')
   const {data,error:listError}=await admin.auth.admin.listUsers()
   check(!listError&&data.users.length===1&&data.users[0].id===account,'registration created an unexpected account')
  })
  await t.step('real issuance via password; same Auth subject, different session; bind before delivery',async()=>{
   const bound:string[]=[]
   const result=await issue(old.access_token,org,{
    ...adapter,
    async resolve(p,requested){check(p.accountId===account&&requested===org,'source context');return {profileId:profile,organizationId:org}},
    async bind(p,fresh,target){check(p.sessionId===source.sessionId&&fresh.accountId===account&&fresh.sessionId!==p.sessionId&&target.profileId===profile,'distinct session');bound.push(fresh.sessionId);return profile},
   })
   check(result&&bound.length===1,'issued after bind')
   const first=await adapter.verify(result.accessToken)
   check(first?.sessionId===bound[0],'fresh token verified')
   const freshClient=client()
   const {data:refreshed,error:refreshError}=await freshClient.auth.refreshSession({refresh_token:result.refreshToken})
   check(!refreshError&&refreshed.session,'fresh session refresh')
   const after=await adapter.verify(refreshed.session.access_token)
   check(after?.sessionId===first.sessionId&&after.accountId===account,'refresh retains scope key')
   await adapter.revokeFresh(refreshed.session.access_token)
   const {error:revokedRefresh}=await client().auth.refreshSession({refresh_token:refreshed.session.refresh_token})
   check(revokedRefresh,'revoked refresh denied')
   const {data:originalRefresh,error:originalError}=await initial.auth.refreshSession({refresh_token:old.refresh_token})
   check(!originalError&&originalRefresh.session,'other session still refreshes after local revoke')
   const kept=await adapter.verify(originalRefresh.session.access_token)
   check(kept?.sessionId===source.sessionId,'source scope key unchanged')
  })
  await t.step('wrong password and concurrent email rename cannot create an account',async()=>{
   const wrong=createCanonicalAuthAdapter({url,anonKey,serviceKey,reauthPassword:password+'wrong'})
   let rejected=false
   try{await wrong.issueFresh(account)}catch{rejected=true}
   check(rejected,'incorrect password denied')
   let renamed=false
   const racing=createCanonicalAuthAdapter({url,anonKey,serviceKey,reauthPassword:password,fetch:async(input,init)=>{
    const req=new Request(input,init)
    check(new URL(req.url).origin===url,'local URL only')
    if(new URL(req.url).pathname==='/auth/v1/token'&&!renamed){
     const {error}=await admin.auth.admin.updateUserById(account,{email:'renamed-'+crypto.randomUUID()+'@example.invalid',email_confirm:true})
     check(!error,'rename between lookup and sign-in')
     renamed=true
    }
    return fetch(req)
   }})
   rejected=false
   try{await racing.issueFresh(account)}catch{rejected=true}
   check(renamed&&rejected,'stale email refused')
   const {data,error}=await admin.auth.admin.listUsers()
   check(!error&&data.users.length===1&&data.users[0].id===account,'no extra Auth user')
  })
 }finally {
  // No credentials or Auth response bodies in output.
  const {error}=await admin.auth.admin.deleteUser(account)
  check(!error,'synthetic account cleanup')
 }
})

// RFC 6238 six-digit SHA-1 TOTP, using only the synthetic enrollment secret
// in memory. No QR images, secrets, OTPs, or token bodies in assertions/logs.
async function totp(secret:string):Promise<string>{
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
 const bytes:number[]=[]
 let buffer=0,bits=0
 for(const c of secret.toUpperCase().replace(/=+$/,'')){
  const n=alphabet.indexOf(c);check(n>=0,'invalid synthetic TOTP encoding')
  buffer=(buffer<<5)|n;bits+=5
  if(bits>=8){bits-=8;bytes.push((buffer>>bits)&255)}
 }
 const counter=new Uint8Array(8)
 new DataView(counter.buffer).setBigUint64(0,BigInt(Math.floor(Date.now()/30000)))
 const key=await crypto.subtle.importKey('raw',Uint8Array.from(bytes),{name:'HMAC',hash:'SHA-1'},false,['sign'])
 const digest=new Uint8Array(await crypto.subtle.sign('HMAC',key,counter))
 const offset=digest[digest.length-1]&15
 return String((new DataView(digest.buffer).getUint32(offset)&0x7fffffff)%1000000).padStart(6,'0')
}

Deno.test('real local Auth: verified TOTP and AAL2 are not downgraded by candidate switching',async()=>{
 const email='candidate-mfa-'+crypto.randomUUID()+'@example.invalid'
 const {data:created,error:createError}=await admin.auth.admin.createUser({email,password,email_confirm:true})
 check(!createError&&created.user,'create synthetic MFA account')
 const account=created.user.id
 try{
  const initial=client()
  const {data:signed,error:signError}=await initial.auth.signInWithPassword({email,password})
  check(!signError&&signed.session,'synthetic MFA sign-in')
  const old=signed.session
  const adapter=createCanonicalAuthAdapter({url,anonKey,serviceKey,reauthPassword:password})
  check((await adapter.verify(old.access_token))?.accountId===account,'eligible before TOTP enrollment')
  // Enroll while the source and the admin factor preflight were still AAL1.
  // Interpose ONLY in the disposable Auth request, before password reauth.
  let enrolled=false,aal2Token=''
  const racing=createCanonicalAuthAdapter({url,anonKey,serviceKey,reauthPassword:password,fetch:async(input,init)=>{
   const req=new Request(input,init)
   check(new URL(req.url).origin===url,'local MFA URL only')
   if(new URL(req.url).pathname==='/auth/v1/token'&&!enrolled){
    const {data:f,error:enrollError}=await initial.auth.mfa.enroll({factorType:'totp',friendlyName:'CI TOTP'})
    check(!enrollError&&f?.totp?.secret,'synthetic TOTP enrollment')
    // Avoid calculating a code in the final second of its validity window.
    const remaining=30000-Date.now()%30000
    if(remaining<1500)await new Promise(r=>setTimeout(r,remaining+100))
    const {data:verified,error:verifyError}=await initial.auth.mfa.challengeAndVerify({factorId:f.id,code:await totp(f.totp.secret)})
    check(!verifyError&&verified?.access_token,'synthetic TOTP verification')
    aal2Token=verified.access_token
    enrolled=true
   }
   return fetch(req)
  }})
  let bindCalls=0
  const result=await issue(old.access_token,org,{
   ...racing,
   async resolve(){return {profileId:profile,organizationId:org}},
   async bind(){bindCalls++;return profile},
  })
  check(enrolled&&aal2Token&&result===null&&bindCalls===0,'MFA enrollment race delivered or bound a candidate session')
  const {data:factors,error:factorError}=await admin.auth.admin.mfa.listFactors({userId:account})
  check(!factorError&&factors?.factors.some(f=>f.status==='verified'),'real verified factor exists')
  const {data:level,error:levelError}=await initial.auth.mfa.getAuthenticatorAssuranceLevel()
  check(!levelError&&level?.currentLevel==='aal2','real Auth reports AAL2')
  check(await adapter.verify(aal2Token)===null,'AAL2 source accepted by unsupported candidate')
  check(await adapter.verify(old.access_token)===null,'old AAL1 token bypassed verified MFA')
  let rejected=false
  try{await adapter.issueFresh(account)}catch{rejected=true}
  check(rejected,'verified MFA bypassed admin factor gate')
  const {data:users,error:listError}=await admin.auth.admin.listUsers()
  check(!listError&&users.users.length===1&&users.users[0].id===account,'MFA race added unexpected account')
 }finally{
  const {error}=await admin.auth.admin.deleteUser(account)
  check(!error,'synthetic MFA account cleanup')
 }
})
