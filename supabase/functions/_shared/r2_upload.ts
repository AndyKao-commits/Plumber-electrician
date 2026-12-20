// Internal server-only coordinator. It must be called only after the web JWT
// or LINE binding is verified; no HTTP handler imports it in this phase.
type UploadPurpose = 'site_photo' | 'line_photo' | 'receipt'
type UploadInput = {
  id: string
  organizationId: string
  actorId: string
  siteId: string | null
  purpose: UploadPurpose
  contentType: string
  bytes: Uint8Array
}
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{data: unknown; error: unknown}>
type Transport = {
  put(key: string, body: Uint8Array, contentType: string): Promise<Response>
  head(key: string): Promise<Response>
  get(key: string): Promise<Response>
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
async function sha256(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('')
}
export async function uploadVerifiedR2Media(input: UploadInput, rpc: Rpc, transport: Transport) {
  const {id,organizationId,actorId,siteId,purpose,contentType}=input
  if (![id,organizationId,actorId].every(value=>uuid.test(value)) ||
      (siteId!==null&&!uuid.test(siteId)) ||
      !['site_photo','line_photo','receipt'].includes(purpose) ||
      (purpose==='site_photo'&&!siteId) ||
      !['image/jpeg','image/png','image/webp'].includes(contentType) ||
      input.bytes.byteLength<1 || input.bytes.byteLength>2_000_000_000) throw Error('R2_UPLOAD_INVALID')
  // Snapshot the body so it cannot change between hashing and PUT.
  const bytes=Uint8Array.from(input.bytes)
  const digest=await sha256(bytes)
  const key=organizationId+'/'+actorId+'/r2/'+id
  const call=async(name:string,args:Record<string,unknown>,state:string)=>{
    const {data,error}=await rpc(name,args)
    if(error || !data || typeof data!=='object') throw Error('R2_'+state.toUpperCase()+'_UNCONFIRMED')
    const row=data as Record<string,unknown>
    if(row.id!==id||row.organization_id!==organizationId||row.actor_id!==actorId||
       row.site_id!==siteId||row.purpose!==purpose||row.object_key!==key||row.content_type!==contentType||
       row.byte_size!==bytes.byteLength||row.sha256!==digest||row.state!==state) throw Error('R2_LEDGER_MISMATCH')
  }
  const transition=(action:string, state:string, evidence:Record<string,unknown>={})=>
    call('r2_transition_media',{p_id:id,p_org:organizationId,p_action:action,...evidence},state)
  await call('r2_reserve_media',{
    p_id:id,p_org:organizationId,p_actor:actorId,p_site:siteId,p_purpose:purpose,
    p_bytes:bytes.byteLength,p_type:contentType,p_sha256:digest,
  },'reserved')
  await transition('claim','writing')
  // From this point onwards, DO NOT auto-retry, cancel or free the reservation,
  // even on a timeout: an in-flight PUT could have succeeded.
  const put=await transport.put(key,bytes,contentType)
  if(!put.ok)throw Error('R2_PUT_UNCONFIRMED')
  const head=await transport.head(key)
  if(!head.ok||head.headers.get('content-length')!==String(bytes.byteLength)||
    head.headers.get('content-type')!==contentType) throw Error('R2_HEAD_MISMATCH')
  const get=await transport.get(key)
  if(!get.ok)throw Error('R2_READ_UNCONFIRMED')
  // Read bounded chunks, rather than trust a provider header alone.
  const reader=get.body?.getReader()
  if(!reader)throw Error('R2_READ_UNCONFIRMED')
  const observed=new Uint8Array(bytes.byteLength)
  let offset=0
  try {
    while(true){
      const {done,value}=await reader.read()
      if(done)break
      if(offset+value.byteLength>observed.byteLength)throw Error('R2_READ_LENGTH_MISMATCH')
      observed.set(value,offset);offset+=value.byteLength
    }
  } finally { await reader.cancel().catch(()=>{}); reader.releaseLock() }
  if(offset!==bytes.byteLength||await sha256(observed)!==digest)throw Error('R2_READ_HASH_MISMATCH')
  await transition('stored','stored',{p_observed_bytes:offset,p_observed_sha256:digest})
  return {id,objectKey:key,byteSize:offset,sha256:digest}
}
