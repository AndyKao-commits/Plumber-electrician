// Deployment-selected contract, never selected by request data. The canonical
// DB marker is installed with the candidate SQL, not by an Edge environment
// variable. A mismatch/error must never cause a legacy fallback.
export const CANONICAL_CONTRACT='canonical-v1'
export function workspaceRuntime(value:string|undefined):'legacy'|'canonical'|'blocked' {
 if(value===undefined||value===''||value==='legacy')return 'legacy'
 return value===CANONICAL_CONTRACT?'canonical':'blocked'
}
export async function canonicalRuntimeReady(rpc:()=>PromiseLike<{data:unknown;error:unknown}>):Promise<boolean>{
 try{const result=await rpc();return !result.error&&result.data===CANONICAL_CONTRACT}catch{return false}
}
export function canonicalHttpsOrigin(value:string|undefined):string|null{
 if(!value)return null
 try{const u=new URL(value);return u.protocol==='https:'&&u.origin===value&&!u.username&&!u.password?u.origin:null}catch{return null}
}

// Legacy identity-mutating Edge routes must fail closed even if an instance
// has stale deployment configuration. Only the explicit missing-function
// response is compatible with the old database; transport/ACL errors are not.
export async function legacyMemberMutationAllowed(value:string|undefined,rpc:()=>PromiseLike<{data:unknown;error:unknown}>):Promise<boolean>{
 if(workspaceRuntime(value)!=='legacy')return false
 try{
  const result=await rpc()
  const e=result.error as {code?:unknown}|null
  return result.data==null&&e?.code==='PGRST202'
 }catch{return false}
}
