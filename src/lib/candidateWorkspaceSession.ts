// Candidate browser handoff only; enabled by the application on isolated CI loopback.
// The active client is NEVER mutated, and its session is not revoked (it may
// still be in use by another tab). The caller publishes a fresh tab key only
// after this function has independently checked the Auth and business scope.
type Result={data:unknown;error:unknown}
type Client={
 auth:{
  getSession():PromiseLike<Result>;
  getUser(token:string):PromiseLike<Result>;
  setSession(tokens:{access_token:string;refresh_token:string}):PromiseLike<Result>;
  signOut(options:{scope:'local'}):PromiseLike<unknown>;
  stopAutoRefresh():PromiseLike<unknown>|void;
 };
 rpc(name:string):PromiseLike<Result>;
}
type Scope={accountId:string;profileId:string;organizationId:string}
type Reauth={password:string;totp?:{factorId:string;code:string}}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function row(raw:unknown):Record<string,unknown>|null{
 return raw&&typeof raw==='object'&&!Array.isArray(raw)?raw as Record<string,unknown>:null
}
function id(v:unknown):v is string{return typeof v==='string'&&uuid.test(v)}
// Only after explicit Auth getUser(token) has validated that exact JWT.
function claims(token:string,account:string){
 try{
  const parts=token.split('.')
  if(parts.length!==3)return null
  const raw=parts[1].replace(/-/g,'+').replace(/_/g,'/')
  const c=row(JSON.parse(atob(raw.padEnd(Math.ceil(raw.length/4)*4,'='))))
  if(!c||c.sub!==account||!id(c.session_id)||(c.aal!=='aal1'&&c.aal!=='aal2')||c.role!=='authenticated')return null
  return {sessionId:c.session_id,assurance:c.aal}
 }catch{return null}
}
async function verified(client:Client,token:string){
 const {data,error}=await client.auth.getUser(token)
 const accountId=row(row(data)?.user)?.id
 if(error||!id(accountId))return null
 const identity=claims(token,accountId)
 return identity?{accountId,...identity}:null
}
export async function readCandidateWorkspace(client:Client):Promise<Scope|null>{
 const {data,error}=await client.rpc('candidate_current_workspace')
 if(error)throw Error('無法確認團隊身分')
 const r=row(data)
 if(!r)return null
 if(!id(r.account_id)||!id(r.profile_id)||!id(r.organization_id))throw Error('團隊身分資料異常')
 return {accountId:r.account_id,profileId:r.profile_id,organizationId:r.organization_id}
}
export async function adoptCandidateWorkspace(options:{
 source:Client;organizationId:string|null;reauth:Reauth;
 request:(token:string,body:Reauth&{action:'switch';organizationId:string|null})=>Promise<unknown>;
 createNext:()=>Client;assertConnected:()=>void;
 beforeCommit?:()=>Promise<void>;commit:(scope:Scope)=>void;discard:()=>void;
}):Promise<Scope>{
 const {source,organizationId,reauth,assertConnected}=options
 if(organizationId!==null&&!id(organizationId))throw Error('無法確認團隊')
 assertConnected()
 const raw=await source.auth.getSession()
 const sourceToken=row(row(raw.data)?.session)?.access_token
 assertConnected()
 if(raw.error||typeof sourceToken!=='string'||!sourceToken)throw Error('尚未登入')
 const original=await verified(source,sourceToken)
 assertConnected()
 if(!original)throw Error('登入已失效')
 const response=row(await options.request(sourceToken,{action:'switch',organizationId,password:reauth.password,...(reauth.totp?{totp:reauth.totp}:{})}))
 assertConnected()
 if(!response||!id(response.profileId)||!id(response.organizationId)||
  (organizationId!==null&&response.organizationId!==organizationId)||
  typeof response.accessToken!=='string'||!response.accessToken||response.accessToken===sourceToken||
  typeof response.refreshToken!=='string'||!response.refreshToken)throw Error('團隊切換失敗')
 const next=options.createNext()
 let committed=false,safeToRevoke=false
 try{
  // Prove that the exact token is for the same account, a DIFFERENT session,
  // before storing or revoking any credentials; never revoke an existing one.
  const fresh=await verified(next,response.accessToken)
  assertConnected()
  if(!fresh||fresh.accountId!==original.accountId||fresh.sessionId===original.sessionId)throw Error('團隊登入驗證失敗')
  if(fresh.assurance!==original.assurance)throw Error('登入驗證等級不符')
  const accepted=await next.auth.setSession({access_token:response.accessToken,refresh_token:response.refreshToken})
  const acceptedSession=row(row(accepted.data)?.session)
  if(!accepted.error&&acceptedSession?.access_token===response.accessToken)safeToRevoke=true
  assertConnected()
  if(!safeToRevoke)throw Error('團隊登入驗證失敗')
  const scope=await readCandidateWorkspace(next)
  assertConnected()
  if(!scope||scope.accountId!==original.accountId||scope.profileId!==response.profileId||scope.organizationId!==response.organizationId)throw Error('團隊業務身分不符')
  if(options.beforeCommit){await options.beforeCommit();assertConnected()}
  options.commit(scope)
  committed=true
  return scope
 }finally{
  if(!committed){
   if(safeToRevoke){try{await next.auth.signOut({scope:'local'})}catch{/* discard local candidate regardless */}}
   options.discard()
  }
  try{await next.auth.stopAutoRefresh()}catch{/* never report a committed handoff as failed */}
 }
}
