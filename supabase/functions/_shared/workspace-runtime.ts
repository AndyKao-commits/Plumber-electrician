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
