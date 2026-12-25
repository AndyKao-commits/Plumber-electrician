// Candidate HTTP boundary. Deployed entry requires explicit contract and DB readiness.
// No caller-supplied identity/role, password or OTP logging, session caching,
// registration, magic links, or mutation replay.
import {createCanonicalAuthAdapter} from './canonical-adapter.ts'
import {changeCanonicalInitialPassword,parseInitialPassword} from './canonical-password.ts'
import {issueCanonicalWorkspaceSession} from './canonical-issuer.ts'

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const limit=8192
type SwitchInput={organizationId:string|null;password:string;totp?:{factorId:string;code:string}}
function object(raw:unknown):Record<string,unknown>|null{
 return raw&&typeof raw==='object'&&!Array.isArray(raw)?raw as Record<string,unknown>:null
}
function parse(raw:unknown):SwitchInput|null{
 const r=object(raw)
 if(!r||r.action!=='switch'||
   !Object.keys(r).every(k=>['action','organizationId','password','totp'].includes(k))||
   (r.organizationId!==null&&(typeof r.organizationId!=='string'||!uuid.test(r.organizationId)))||
   typeof r.password!=='string'||!r.password||r.password.length>1024)return null
 const input:SwitchInput={organizationId:r.organizationId,password:r.password}
 if('totp' in r){
  const t=object(r.totp)
  if(!t||Object.keys(t).length!==2||typeof t.factorId!=='string'||!uuid.test(t.factorId)||typeof t.code!=='string'||!/^\d{6}$/.test(t.code))return null
  input.totp={factorId:t.factorId,code:t.code}
 }
 return input
}
async function readBody(req:Request):Promise<unknown>{
 if(!req.body)return null
 const declared=req.headers.get('content-length')
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>limit))return null
 const reader=req.body.getReader(),chunks:Uint8Array[]=[]
 let size=0
 try{
  while(true){
   const {done,value}=await reader.read()
   if(done)break
   size+=value.byteLength
   if(size>limit){await reader.cancel();return null}
   chunks.push(value)
  }
  const bytes=new Uint8Array(size)
  let offset=0
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
 }catch{return null}finally{reader.releaseLock()}
}
export function createCanonicalSwitchHandler(config:{url:string;anonKey:string;serviceKey:string;allowedOrigin:string}){
 const headers={
  'Content-Type':'application/json','Cache-Control':'no-store','Pragma':'no-cache',
  'Vary':'Origin','X-Content-Type-Options':'nosniff',
  'Access-Control-Allow-Origin':config.allowedOrigin,
  'Access-Control-Allow-Headers':'authorization, apikey, content-type',
  'Access-Control-Allow-Methods':'POST, OPTIONS',
 }
 const reply=(status:number,value:unknown)=>new Response(JSON.stringify(value),{status,headers})
 return async(req:Request):Promise<Response>=>{
  const origin=req.headers.get('Origin')
  if(origin&&origin!==config.allowedOrigin)return reply(403,{error:'無法確認團隊操作權限'})
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
  if(req.method!=='POST')return reply(405,{error:'無效的團隊操作'})
  const auth=req.headers.get('Authorization')??''
  if(!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(auth))return reply(401,{error:'尚未登入'})
  if(req.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/json')return reply(415,{error:'無效的團隊操作'})
  const raw=await readBody(req)
  const initial=parseInitialPassword(raw)
  if(initial){
   try{
    const result=await changeCanonicalInitialPassword(config,auth.slice(7),initial)
    if(result==='ok')return reply(200,{changed:true})
    if(result==='denied')return reply(403,{error:'目前密碼或首次改密驗證失敗'})
   }catch{/* credential outcome may be unknown; do not retry */}
   return reply(503,{error:'改密結果尚未確認，請重新登入並確認目前密碼'})
  }
  const body=parse(raw)
  if(!body)return reply(400,{error:'無效的團隊操作'})
  try{
   const adapter=createCanonicalAuthAdapter({url:config.url,anonKey:config.anonKey,serviceKey:config.serviceKey,
    reauthPassword:body.password,...(body.totp?{reauthTotp:body.totp}:{})})
   const result=await issueCanonicalWorkspaceSession(auth.slice(7),body.organizationId,adapter)
   if(!result)return reply(403,{error:'無法確認團隊操作權限'})
   return reply(200,result)
  }catch{return reply(503,{error:'團隊服務暫時無法使用'})}
 }
}
