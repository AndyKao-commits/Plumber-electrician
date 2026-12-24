const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
type Rpc=(name:string,args:Record<string,unknown>)=>PromiseLike<{data:unknown;error:unknown}>
type Transport={remove(key:string):Promise<Response>;head(key:string):Promise<Response>}
type ObjectRow={kind:'media'|'legacy';object_key:string;logical_path:string;attempts:number}
function parseClaim(value:unknown,requestId:string,limit:number){
 const row=value as Record<string,unknown>|null,lease=String(row?.lease_token??''),objects=row?.objects
 if(!row||row.request_id!==requestId||!uuid.test(lease)||!Array.isArray(objects)||objects.length>limit)throw Error('CLOSURE_CLAIM_INVALID')
 const seenKeys=new Set<string>()
 const parsed=objects.map(x=>{const o=x as Record<string,unknown>;if(!['media','legacy'].includes(String(o.kind))||typeof o.object_key!=='string'||!o.object_key||typeof o.logical_path!=='string'||!o.logical_path||!Number.isInteger(o.attempts)||Number(o.attempts)<1)throw Error('CLOSURE_OBJECT_INVALID');if(seenKeys.has(o.object_key))throw Error('CLOSURE_DUPLICATE_OBJECT');seenKeys.add(o.object_key);return o as ObjectRow})
 return {lease,objects:parsed}
}
export async function runWorkspaceClosureR2Batch(requestId:string,rpc:Rpc,transport:Transport,limit=10){
 if(!uuid.test(requestId)||!Number.isInteger(limit)||limit<1||limit>25)throw Error('CLOSURE_BATCH_INVALID')
 const prepared=await rpc('candidate_prepare_workspace_closure_objects',{p_request:requestId})
 if(prepared.error||!prepared.data)throw Error('CLOSURE_PREPARE_FAILED')
 const claimed=await rpc('candidate_claim_workspace_closure_objects',{p_request:requestId,p_limit:limit})
 if(claimed.error)throw Error('CLOSURE_CLAIM_FAILED')
 const {lease,objects}=parseClaim(claimed.data,requestId,limit)
 let processed=0
 for(const object of objects){
  const removed=await transport.remove(object.object_key)
  if(!removed.ok)throw Error('CLOSURE_DELETE_UNCONFIRMED')
  const observed=await transport.head(object.object_key)
  if(observed.status!==404)throw Error('CLOSURE_ABSENCE_UNCONFIRMED')
  const receipt='r2-delete-'+removed.status+'-head-404'
  const recorded=await rpc('candidate_record_workspace_object_deleted',{p_request:requestId,p_lease:lease,p_kind:object.kind,p_object_key:object.object_key,p_receipt:receipt})
  if(recorded.error||!recorded.data)throw Error('CLOSURE_RECEIPT_FAILED')
  processed++
 }
 return {requestId,claimed:objects.length,processed}
}
