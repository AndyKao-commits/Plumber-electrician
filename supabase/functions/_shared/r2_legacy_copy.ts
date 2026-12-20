// Copy-only migration helper. It never alters a provider pointer or a source.
type Source = {id:string; name:string; version:string; bytes:number; content_type:string}
type Transport = {
  put(key:string,body:Uint8Array,type:string):Promise<Response>
  head(key:string):Promise<Response>
  get(key:string):Promise<Response>
}
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const types=['image/jpeg','image/png','image/webp','image/heic','image/heif']
export async function digestBytes(bytes:Uint8Array){
  const hash=await crypto.subtle.digest('SHA-256',Uint8Array.from(bytes))
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}
async function readExact(response:Response,size:number,type:string) {
  if(!response.ok || response.headers.get('content-type')!==type || !response.body)throw Error('COPY_READ_FAILED')
  const declared=response.headers.get('content-length')
  if(declared!==null && declared!==String(size))throw Error('COPY_SIZE_MISMATCH')
  const reader=response.body.getReader(), bytes=new Uint8Array(size)
  let offset=0
  try {
    while(true){
      const {done,value}=await reader.read()
      if(done)break
      if(offset+value.byteLength>size)throw Error('COPY_SIZE_MISMATCH')
      bytes.set(value,offset);offset+=value.byteLength
    }
  } finally {await reader.cancel().catch(()=>{});reader.releaseLock()}
  if(offset!==size)throw Error('COPY_SIZE_MISMATCH')
  return bytes
}
export async function copyLegacyMedia(source:Source,download:()=>Promise<Response>,r2:Transport){
  const parts=source.name.split('/')
  if(!uuid.test(source.id)||!uuid.test(parts[0]??'')||!uuid.test(parts[1]??'')||
    parts.length<3||parts.some(p=>!p||p==='.'||p==='..'||/[\\\u0000-\u001f\u007f]/.test(p))||
    !source.version||source.version.length>128||!Number.isSafeInteger(source.bytes)||
    source.bytes<1||source.bytes>15728640||!types.includes(source.content_type))throw Error('COPY_SOURCE_INVALID')
  const bytes=await readExact(await download(),source.bytes,source.content_type)
  const sha256=await digestBytes(bytes)
  const key=parts[0]+'/'+parts[1]+'/legacy/'+source.id+'/'+sha256
  // Conditional put; an existing destination is accepted only after full verification.
  const put=await r2.put(key,bytes,source.content_type)
  if(!put.ok&&put.status!==412)throw Error('COPY_PUT_UNCONFIRMED')
  const head=await r2.head(key)
  if(!head.ok||head.headers.get('content-length')!==String(source.bytes)||
      head.headers.get('content-type')!==source.content_type)throw Error('COPY_HEAD_MISMATCH')
  const copied=await readExact(await r2.get(key),source.bytes,source.content_type)
  if(await digestBytes(copied)!==sha256)throw Error('COPY_HASH_MISMATCH')
  // Re-read the source; if it changed while copying, never certify this copy.
  if(await digestBytes(await readExact(await download(),source.bytes,source.content_type))!==sha256)throw Error('COPY_SOURCE_CHANGED')
  return {source_id:source.id,source_version:source.version,object_key:key,byte_size:source.bytes,content_type:source.content_type,sha256}
}
