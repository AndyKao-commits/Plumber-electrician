// Trust only an authorized database deletion intent, never a caller's physical
// R2 key. Release capacity only after verified 404 from the correct object.
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
export function isR2MediaPath(path:unknown):path is string {
 if(typeof path!=='string')return false
 const p=path.split('/')
 return p.length===4&&uuid.test(p[0])&&uuid.test(p[1])&&p[2]==='r2'&&uuid.test(p[3])
}
export function isLogicalMediaPath(path:unknown):path is string {
 if(typeof path!=='string'||new TextEncoder().encode(path).length>1024)return false
 const p=path.split('/')
 return p.length>=3&&uuid.test(p[0])&&uuid.test(p[1])&&p.every(x=>x&&x!=='.'&&x!=='..'&&!/[\\\u0000-\u001f\u007f]/.test(x))&&(p[2]!=='r2'||isR2MediaPath(path))
}
type Rpc=(name:string,args:Record<string,unknown>)=>PromiseLike<{data:unknown;error:unknown}>
type Transport={remove(key:string):Promise<Response>;head(key:string):Promise<Response>}
export async function deleteVerifiedR2Media(path:string,prepare:()=>PromiseLike<{data:unknown;error:unknown}>,rpc:Rpc,transport:Transport){
 if(!isLogicalMediaPath(path))throw Error('R2_DELETE_PATH_INVALID')
 const [org,actor]=path.split('/')
 const {data,error}=await prepare()
 if(error||!data||typeof data!=='object')throw Error('R2_DELETE_UNAUTHORIZED')
 const row=data as Record<string,unknown>
 const key=row.object_key
 const id=row.id
 const alias=!isR2MediaPath(path)
 if(typeof id!=='string'||!uuid.test(id)||typeof key!=='string'||row.organization_id!==org||row.state!=='delete_pending')throw Error('R2_DELETE_INTENT_MISMATCH')
 if(alias){
  const p=key.split('/')
  if(row.path!==path||typeof row.source_version!=='string'||!row.source_version||p.length!==5||p[0]!==org||p[1]!==actor||p[2]!=='legacy'||p[3]!==id||!/^[0-9a-f]{64}$/.test(p[4]))throw Error('R2_ALIAS_INTENT_MISMATCH')
 }else if(key!==path||id!==path.split('/')[3])throw Error('R2_DELETE_INTENT_MISMATCH')
 // No automatic retries. Network uncertainty leaves the charge and intent
 // intact. An explicit later action may safely repeat DELETE of this UUID.
 const removed=await transport.remove(key)
 if(!removed.ok)throw Error('R2_DELETE_UNCONFIRMED')
 const observed=await transport.head(key)
 if(observed.status!==404)throw Error('R2_ABSENCE_UNCONFIRMED')
 const result=alias?await rpc('r2_confirm_alias_deleted',{p_id:id,p_org:org,p_path:path,p_version:row.source_version,p_key:key}):await rpc('r2_transition_media',{p_id:id,p_org:org,p_action:'confirm_deleted',p_confirmed_missing:true})
 const confirmed=result.data as Record<string,unknown>|null
 if(result.error||!confirmed||confirmed.id!==id||confirmed.organization_id!==org||confirmed.object_key!==key||confirmed.state!=='released')throw Error('R2_RELEASE_UNCONFIRMED')
 return path
}
