// Candidate adapter; production entrypoint requires explicit contract and DB readiness. Never log Auth payloads.
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {issueCanonicalWorkspaceSession} from './canonical-issuer.ts'

type Dependencies=Parameters<typeof issueCanonicalWorkspaceSession>[2]
type Principal=NonNullable<Awaited<ReturnType<Dependencies['verify']>>>
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function record(x:unknown):Record<string,unknown>|null {
 return x!==null&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:null
}
// Decode only AFTER Auth getUser has validated THIS exact token.
function verifiedClaims(token:string,accountId:string):Principal|null{
 try {
  const parts=token.split('.')
  if(parts.length!==3||parts.some(p=>!p))return null
  const body=parts[1].replace(/-/g,'+').replace(/_/g,'/')
  const claims=record(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(body.padEnd(Math.ceil(body.length/4)*4,'=')),c=>c.charCodeAt(0)))))
  if(!claims||claims.sub!==accountId||claims.role!=='authenticated'||(claims.aal!=='aal1'&&claims.aal!=='aal2')||
    typeof claims.session_id!=='string'||!uuid.test(claims.session_id)||
    typeof claims.exp!=='number'||claims.exp<=Math.floor(Date.now()/1000))return null
  return {accountId,sessionId:claims.session_id,assurance:claims.aal}
 } catch { return null }
}
function eligibleUser(raw:unknown):raw is {id:string;email:string;email_confirmed_at:string;factors?:unknown} {
 const user=record(raw),app=record(user?.app_metadata)
 return !!user&&typeof user.id==='string'&&uuid.test(user.id)&&
  typeof user.email==='string'&&!!user.email&&typeof user.email_confirmed_at==='string'&&!!user.email_confirmed_at&&
  user.is_anonymous!==true&&app?.workspace_internal_actor!==true
}
function verifiedTotp(factors:unknown,id:string){
 return Array.isArray(factors)&&factors.some(f=>{
  const row=record(f);return row?.id===id&&row.status==='verified'&&row.factor_type==='totp'
 })
}
export function createCanonicalAuthAdapter(config:{url:string;anonKey:string;serviceKey:string;reauthPassword:string;reauthTotp?:{factorId:string;code:string};fetch?:typeof fetch}):Dependencies {
 const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
 const options={auth,...(config.fetch?{global:{fetch:config.fetch}}:{})}
 const newAnon=()=>createClient(config.url,config.anonKey,options)
 const admin=createClient(config.url,config.serviceKey,options)
 const mfa=config.reauthTotp
 const validMfa=!!mfa&&uuid.test(mfa.factorId)&&/^\d{6}$/.test(mfa.code)
 async function identity(token:string){
  const {data,error}=await newAnon().auth.getUser(token)
  if(error||!eligibleUser(data.user))return null
  const principal=verifiedClaims(token,data.user.id)
  return principal?{principal,user:data.user}:null
 }
 async function revoke(token:string){
  const {error}=await admin.auth.admin.signOut(token,'local')
  if(error)throw Error('fresh session revoke failed')
 }
 return {
  async verifyIdentity(token){return (await identity(token))?.principal??null},
  async verify(token){
   const verified=await identity(token)
   if(!verified)return null
   const {principal,user}=verified
   if(mfa){
    if(!validMfa||principal.assurance!=='aal2'||!verifiedTotp(user.factors,mfa.factorId))return null
   }else if(principal.assurance!=='aal1'||(user.factors!==undefined&&(!Array.isArray(user.factors)||user.factors.length!==0)))return null
   return principal
  },
  async resolve(source,organizationId){
   const {data,error}=await admin.rpc('candidate_resolve_workspace',{
    p_account:source.accountId,p_source_session:source.sessionId,p_org:organizationId,
   })
   const row=record(data)
   if(error||typeof row?.profile_id!=='string'||typeof row.organization_id!=='string')return null
   return {profileId:row.profile_id,organizationId:row.organization_id}
  },
  async issueFresh(accountId,source){
   if(!config.reauthPassword)throw Error('reauthentication required')
   if(mfa&&(!validMfa||source?.accountId!==accountId||source.assurance!=='aal2'))throw Error('MFA reauthentication required')
   const {data:account,error:readError}=await admin.auth.admin.getUserById(accountId)
   if(readError||!eligibleUser(account.user)||account.user.id!==accountId)throw Error('account unavailable')
   // Password only authenticates an existing person; neither magiclink nor
   // signup can mint a different account. The factor is independently
   // identified by verified Auth catalog, not supplied client metadata.
   const {data:factors,error:factorError}=await admin.auth.admin.mfa.listFactors({userId:accountId})
   if(factorError||!Array.isArray(factors?.factors)||
      (mfa?!verifiedTotp(factors.factors,mfa.factorId):factors.factors.length!==0))throw Error('MFA unavailable')
   const c=newAnon()
   const {data,error}=await c.auth.signInWithPassword({email:account.user.email,password:config.reauthPassword})
   if(error||data.user?.id!==accountId||data.session?.user.id!==accountId||
     !data.session.access_token||!data.session.refresh_token)throw Error('session unavailable')
   const first=data.session
   if(!mfa)return {accessToken:first.access_token,refreshToken:first.refresh_token}
   // Verify the intermediate AAL1 identity before attempting MFA or cleanup.
   // The user never receives this password-only session.
   const intermediate=await identity(first.access_token)
   if(!intermediate||intermediate.principal.accountId!==accountId||intermediate.principal.sessionId===source?.sessionId)throw Error('fresh identity unavailable')
   let delivered=false
   let cleanupToken=first.access_token
   try{
    if(intermediate.principal.assurance!=='aal1')throw Error('unexpected initial assurance')
    const {data:upgraded,error:upgradeError}=await c.auth.mfa.challengeAndVerify({factorId:mfa.factorId,code:mfa.code})
    if(upgradeError||!upgraded?.access_token||!upgraded.refresh_token)throw Error('MFA verification failed')
    const fresh=await identity(upgraded.access_token)
    if(!fresh||fresh.principal.accountId!==accountId||fresh.principal.sessionId!==intermediate.principal.sessionId)throw Error('MFA session mismatch')
    cleanupToken=upgraded.access_token
    if(fresh.principal.assurance!=='aal2'||!verifiedTotp(fresh.user.factors,mfa.factorId))throw Error('MFA assurance unavailable')
    delivered=true
    return {accessToken:upgraded.access_token,refreshToken:upgraded.refresh_token}
   }finally{
    if(!delivered){try{await revoke(cleanupToken)}catch{/* fail closed */}}
   }
  },
  async bind(source,fresh,target){
   const {data,error}=await admin.rpc('candidate_bind_workspace_session',{
    p_account:source.accountId,p_source_session:source.sessionId,p_session:fresh.sessionId,p_org:target.organizationId,
   })
   return error||typeof data!=='string'?null:data
  },
  revokeFresh:revoke,
 }
}
