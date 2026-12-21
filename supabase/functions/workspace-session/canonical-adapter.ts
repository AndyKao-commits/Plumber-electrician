// Candidate only; not imported by deployed index.ts. Never log Auth payloads.
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {issueCanonicalWorkspaceSession} from './canonical-issuer.ts'

type Dependencies=Parameters<typeof issueCanonicalWorkspaceSession>[2]
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function record(x:unknown):Record<string,unknown>|null {
 return x!==null&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:null
}
// Decode only AFTER Auth getUser has validated THIS exact token. The DB
// additionally checks auth.sessions ownership, expiry and membership.
function verifiedClaims(token:string,accountId:string){
 try {
  const parts=token.split('.')
  if(parts.length!==3||parts.some(p=>!p))return null
  const body=parts[1].replace(/-/g,'+').replace(/_/g,'/')
  const claims=record(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(body.padEnd(Math.ceil(body.length/4)*4,'=')),c=>c.charCodeAt(0)))))
  if(!claims||claims.sub!==accountId||claims.role!=='authenticated'||claims.aal!=='aal1'||
    typeof claims.session_id!=='string'||!uuid.test(claims.session_id)||
    typeof claims.exp!=='number'||claims.exp<=Math.floor(Date.now()/1000))return null
  return {accountId,sessionId:claims.session_id}
 } catch { return null }
}
function eligibleUser(raw:unknown):raw is {id:string;email:string;email_confirmed_at:string} {
 const user=record(raw),app=record(user?.app_metadata)
 return !!user&&typeof user.id==='string'&&uuid.test(user.id)&&
  typeof user.email==='string'&&!!user.email&&typeof user.email_confirmed_at==='string'&&!!user.email_confirmed_at&&
  user.is_anonymous!==true&&app?.workspace_internal_actor!==true&&
  // Do not turn an MFA-enabled account into an AAL1 magic-link session.
  (user.factors===undefined||Array.isArray(user.factors)&&user.factors.length===0)
}
export function createCanonicalAuthAdapter(config:{url:string;anonKey:string;serviceKey:string;reauthPassword:string;fetch?:typeof fetch}):Dependencies {
 const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
 const options={auth,...(config.fetch?{global:{fetch:config.fetch}}:{})}
 const newAnon=()=>createClient(config.url,config.anonKey,options)
 const admin=createClient(config.url,config.serviceKey,options)
 return {
  async verify(token){
   const {data,error}=await newAnon().auth.getUser(token)
   if(error||!eligibleUser(data.user))return null
   return verifiedClaims(token,data.user.id)
  },
  async resolve(source,organizationId){
   const {data,error}=await admin.rpc('candidate_resolve_workspace',{
    p_account:source.accountId,p_source_session:source.sessionId,p_org:organizationId,
   })
   const row=record(data)
   if(error||typeof row?.profile_id!=='string'||typeof row.organization_id!=='string')return null
   return {profileId:row.profile_id,organizationId:row.organization_id}
  },
  async issueFresh(accountId){
   if(!config.reauthPassword)throw Error('reauthentication required')
   const {data:account,error:readError}=await admin.auth.admin.getUserById(accountId)
   if(readError||!eligibleUser(account.user)||account.user.id!==accountId)throw Error('account unavailable')
   // Never use generateLink(magiclink): it can create an Auth user when
   // the email no longer belongs to this account. Password sign-in only
   // authenticates an existing user; credentials remain request-scoped.
   const {data:factors,error:factorError}=await admin.auth.admin.mfa.listFactors({userId:accountId})
   if(factorError||!Array.isArray(factors?.factors)||factors.factors.length!==0)throw Error('MFA unsupported')
   const {data,error}=await newAnon().auth.signInWithPassword({email:account.user.email,password:config.reauthPassword})
   if(error||data.user?.id!==accountId||data.session?.user.id!==accountId||
     !data.session.access_token||!data.session.refresh_token)throw Error('session unavailable')
   return {accessToken:data.session.access_token,refreshToken:data.session.refresh_token}
  },
  async bind(source,fresh,target){
   const {data,error}=await admin.rpc('candidate_bind_workspace_session',{
    p_account:source.accountId,p_source_session:source.sessionId,p_session:fresh.sessionId,p_org:target.organizationId,
   })
   return error||typeof data!=='string'?null:data
  },
  async revokeFresh(token){
   const {error}=await admin.auth.admin.signOut(token,'local')
   if(error)throw Error('fresh session revoke failed')
  },
 }
}
