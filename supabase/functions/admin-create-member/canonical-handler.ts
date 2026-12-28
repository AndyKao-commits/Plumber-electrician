// Candidate account opening: no public signup, no existing-account linking,
// no client-selected team, and no global Auth deletion after ambiguous writes.
import {workspaceRequestHeaders} from '../_shared/request-workspace.ts'
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {createCanonicalAuthAdapter} from '../workspace-session/canonical-adapter.ts'

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const validUuid=(v:unknown):v is string=>typeof v==='string'&&uuid.test(v)
// Domain-separated, server-secret keyed derivation. Keeps the temporary
// password stable only for this exact explicit opening request, without
// retaining the password or resetting an existing Auth account.
export async function deriveOpeningPassword(serviceKey:string,org:string,login:string,request:string){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(serviceKey),{name:'HMAC',hash:'SHA-256'},false,['sign'])
 const digest=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(JSON.stringify(['member-opening-v1',org,login,request])))
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')+'aA1!'
}
type Config={url:string;anonKey:string;serviceKey:string;allowedOrigin:string}
async function readBody(req:Request):Promise<Record<string,unknown>>{
 const reader=req.body?.getReader()
 if(!reader)throw Error('body required')
 const chunks:Uint8Array[]=[]
 let total=0
 try{
  while(true){
   const {done,value}=await reader.read()
   if(done)break
   total+=value.byteLength
   if(total>4096)throw Error('body too large')
   chunks.push(value)
  }
 }catch(e){await reader.cancel().catch(()=>undefined);throw e}
 finally{reader.releaseLock()}
 const bytes=new Uint8Array(total)
 let pos=0
 for(const chunk of chunks){bytes.set(chunk,pos);pos+=chunk.length}
 const result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
 if(!result||typeof result!=='object'||Array.isArray(result))throw Error('invalid body')
 return result
}
export function createCanonicalMemberHandler(config:Config){
 const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
 const adapter=createCanonicalAuthAdapter({...config,reauthPassword:''})
 return async(req:Request):Promise<Response>=>{
  const origin=req.headers.get('Origin')
  const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{
   'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin',
   ...(origin===config.allowedOrigin?{'Access-Control-Allow-Origin':config.allowedOrigin}:{}),
   'Access-Control-Allow-Headers':'authorization,x-client-info,apikey,content-type',
   'Access-Control-Allow-Methods':'POST, OPTIONS',
  }})
  if(origin!==config.allowedOrigin)return reply({error:'不允許的來源'},403)
  if(req.method==='OPTIONS')return reply({ok:true})
  if(req.method!=='POST')return reply({error:'method not allowed'},405)
  const token=/^Bearer ([^\s]+)$/.exec(req.headers.get('Authorization')??'')?.[1]
  if(!token)return reply({error:'未登入'},401)
  try{
   const identity=await adapter.verifyIdentity!(token)
   if(!identity)return reply({error:'登入已失效'},401)
   const admin=createClient(config.url,config.serviceKey,{auth,global:{headers:workspaceRequestHeaders(req)}})
   const caller=createClient(config.url,config.anonKey,{auth,global:{headers:{Authorization:'Bearer '+token,...workspaceRequestHeaders(req)}}})
   const scope=await caller.rpc('candidate_current_workspace')
   const role=await caller.rpc('current_user_role')
   if(scope.error||role.error||!scope.data||scope.data.account_id!==identity.accountId||
    !validUuid(scope.data.profile_id)||!validUuid(scope.data.organization_id)||role.data!=='boss')
    return reply({error:'僅本團隊老闆可開通帳號'},403)
   const owner=await caller.from('profiles').select('id,organization_id,role').eq('id',scope.data.profile_id).maybeSingle()
   if(owner.error||!owner.data||owner.data.organization_id!==scope.data.organization_id||
    !['boss','owner'].includes(owner.data.role))return reply({error:'僅本團隊老闆可開通帳號'},403)
   let body:Record<string,unknown>
   try{body=await readBody(req)}catch{return reply({error:'無效的請求內容'},400)}
   if(Object.keys(body).some(k=>!['name','account','roleGroupName','expectedOrganizationId','expectedProfileId','openingId','recover'].includes(k))||
     (body.roleGroupName!==null&&body.roleGroupName!==undefined)||
     typeof body.name!=='string'||typeof body.account!=='string'||!validUuid(body.openingId)||
     (body.recover!==undefined&&typeof body.recover!=='boolean'))
    return reply({error:'無效的帳號資料'},400)
   if(body.expectedOrganizationId!==scope.data.organization_id||body.expectedProfileId!==scope.data.profile_id)
    return reply({error:'團隊已變更，請重新確認'},409)
   const name=body.name.trim(),login=body.account.trim().toLowerCase()
   if(!name||Array.from(name).length>40||!(/^[a-z][a-z0-9._-]{5,31}$/.test(login)||/^[0-9]{8,15}$/.test(login)))
    return reply({error:'姓名或帳號格式不符'},400)
   const requestId=body.openingId.toLowerCase()
   const temporaryPassword=await deriveOpeningPassword(config.serviceKey,scope.data.organization_id,login,requestId)
   const openingArgs={p_account:identity.accountId,p_session:identity.sessionId,p_aal:identity.assurance,
    p_actor:scope.data.profile_id,p_org:scope.data.organization_id,p_request:requestId,p_login:login,p_name:name}
   let newId:string
   if(body.recover===true){
    const found=await admin.rpc('candidate_member_opening_status',openingArgs)
    if(found.error||!validUuid(found.data?.id))return reply({error:'無法確認開通識別碼或帳號已非初次開通狀態'},409)
    newId=found.data.id
    // Verify the exact password via Auth; never reset it, never deliver
    // this verification session, and require confirmed local revocation.
    const verifier=createClient(config.url,config.anonKey,{auth})
    const proof=await verifier.auth.signInWithPassword({email:login+'@login.eg.local',password:temporaryPassword})
    if(proof.error||!proof.data.session)return reply({error:'原臨時密碼已變更或無法確認，請聯絡平台管理者'},409)
    const signedId=proof.data.user?.id
    const revoked=await verifier.auth.signOut({scope:'local'})
    if(signedId!==newId||revoked.error)return reply({error:'無法安全確認開通結果'},503)
    const rechecked=await admin.rpc('candidate_member_opening_status',openingArgs)
    if(rechecked.error||rechecked.data?.id!==newId)return reply({error:'開通狀態已變更，請查核名冊'},409)
    if(rechecked.data.profile)return reply({ok:true,user:rechecked.data.profile,temporaryPassword,message:'已確認原帳號開通完成，首次登入需更改密碼。'})
   }else{
    const created=await admin.auth.admin.createUser({
     email:login+'@login.eg.local',password:temporaryPassword,email_confirm:true,
     app_metadata:{workspace_member_creation_id:requestId,workspace_member_creation_org:scope.data.organization_id},
     user_metadata:{name,login_id:login},
    })
    if(created.error||!created.data.user||!validUuid(created.data.user.id))
     return reply({error:'無法開通帳號；如為既有帳號請使用團隊邀請；若先前開通中斷請使用原識別碼確認'},409)
    newId=created.data.user.id
   }
   const registered=await admin.rpc('candidate_register_new_member',{
    ...openingArgs,p_new:newId,p_phone:/^[0-9]+$/.test(login)?login:null,
   })
   if(registered.error||!registered.data||registered.data.id!==newId||
     registered.data.organization_id!==scope.data.organization_id||registered.data.must_change_password!==true)
    return reply({error:'開通結果尚未確認，請使用原開通識別碼確認；勿重複建立'},503)
   return reply({ok:true,user:registered.data,temporaryPassword,
    message:'已建立 '+name+'（帳號 '+login+'）。首次登入需更改密碼。'})
  }catch{
   return reply({error:'開通結果尚未確認，請使用原開通識別碼確認；勿重複建立'},503)
  }
 }
}
