// Isolated candidate only. Auth owns password validation/storage. Never log
// credentials, issue a business session here, or let a client clear the flag.
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {createCanonicalAuthAdapter} from './canonical-adapter.ts'
type Config={url:string;anonKey:string;serviceKey:string}
export type InitialPasswordInput={currentPassword:string;newPassword:string}
export function parseInitialPassword(raw:unknown):InitialPasswordInput|null {
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null
 const r=raw as Record<string,unknown>
 if(r.action!=='initial-password'||Object.keys(r).length!==3||
  typeof r.currentPassword!=='string'||!r.currentPassword||r.currentPassword.length>1024||
  typeof r.newPassword!=='string'||r.newPassword.length<6||new TextEncoder().encode(r.newPassword).byteLength>72||
  r.newPassword===r.currentPassword)return null
 return {currentPassword:r.currentPassword,newPassword:r.newPassword}
}

export async function changeCanonicalInitialPassword(config:Config,token:string,input:InitialPasswordInput):Promise<'ok'|'denied'|'unconfirmed'>{
 const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
 const adapter=createCanonicalAuthAdapter({...config,reauthPassword:input.currentPassword})
 const principal=await adapter.verifyIdentity(token)
 if(!principal)return 'denied'
 const source=createClient(config.url,config.anonKey,{auth,global:{headers:{Authorization:'Bearer '+token}}})
 const original=await source.auth.getUser(token)
 if(original.error||original.data.user?.id!==principal.accountId||!original.data.user.email)return 'denied'
 const preflight=async()=>{
  const {data,error}=await source.rpc('candidate_initial_password_status')
  return !error&&data?.id===principal.accountId&&data.must_change_password===true&&
   input.newPassword!==data.login_id&&(!data.phone||input.newPassword!==String(data.phone).replace(/\D/g,''))
 }
 if(!await preflight())return 'denied'
 const admin=createClient(config.url,config.serviceKey,{auth})
 const proof=createClient(config.url,config.anonKey,{auth})
 // A direct password reauth proves the current credential; this temporary
 // session is never returned or used for a credential update or business read.
 const reauth=await proof.auth.signInWithPassword({email:original.data.user.email,password:input.currentPassword})
 if(reauth.error||!reauth.data.session)return 'denied'
 const proofToken=reauth.data.session.access_token
 try{
  if(reauth.data.user?.id!==principal.accountId||!await preflight())return 'denied'
 }finally{
  const result=await admin.auth.admin.signOut(proofToken,'local')
  if(result.error)throw Error('credential proof cleanup failed')
 }
 // Use the original verified session (including MFA assurance), not the
 // password-only proof or service admin bypass. Enforce Auth's own policy.
 const update=await fetch(config.url+'/auth/v1/user',{
  method:'PUT',headers:{Authorization:'Bearer '+token,apikey:config.anonKey,'Content-Type':'application/json'},
  body:JSON.stringify({password:input.newPassword}),redirect:'error'
 })
 if(!update.ok){await update.arrayBuffer();return 'unconfirmed'}
 const user=await update.json()
 if(user?.id!==principal.accountId)return 'unconfirmed'
 const revoked=await admin.auth.admin.signOut(token,'global')
 if(revoked.error)return 'unconfirmed'
 const finished=await admin.rpc('candidate_finish_initial_password',{p_account:principal.accountId})
 return !finished.error&&finished.data===true?'ok':'unconfirmed'
}
