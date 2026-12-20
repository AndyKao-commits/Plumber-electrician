// Staged write endpoint: no public client can choose the actor or R2 object key.
import {uploadVerifiedR2Media} from '../_shared/r2_upload.ts'
const MAX=15*1024*1024
const headers={'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,x-client-info,apikey,content-type,x-media-purpose,x-media-site,x-media-photo-type','Access-Control-Allow-Methods':'POST, OPTIONS'}
const json=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers})
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
type Actor={id:string;organizationId:string}
type Input={actor:Actor;siteId:string|null;purpose:'site_photo'|'receipt';photoType:string;type:string;bytes:Uint8Array}
export type UploadDeps={
 authenticate(token:string):Promise<Actor|null>
 enabled():boolean|Promise<boolean>
 upload(input:Input):Promise<unknown>
}
export function validImage(bytes:Uint8Array,type:string){
 return type==='image/jpeg'&&bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255 ||
 type==='image/png'&&bytes.length>=8&&[137,80,78,71,13,10,26,10].every((b,i)=>bytes[i]===b) ||
 type==='image/webp'&&bytes.length>=12&&String.fromCharCode(...bytes.subarray(0,4))==='RIFF'&&String.fromCharCode(...bytes.subarray(8,12))==='WEBP'
}
async function boundedBody(req:Request){
 if(!req.body)throw Error('empty body')
 const declared=req.headers.get('content-length')
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>MAX))throw Error('too large')
 const reader=req.body.getReader(),chunks:Uint8Array[]=[]
 let size=0
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX)throw Error('too large');chunks.push(value)}
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
 const bytes=new Uint8Array(size);let offset=0
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
 return bytes
}
export async function handleR2MediaUpload(req:Request,deps:UploadDeps){
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
 if(req.method!=='POST')return json(405,{error:'method not allowed'})
 const auth=req.headers.get('authorization')??''
 if(!auth.startsWith('Bearer ')||auth.length<=7||auth.length>8192)return json(401,{error:'尚未登入'})
 try {
  const actor=await deps.authenticate(auth.slice(7))
  if(!actor)return json(401,{error:'登入已失效'})
  if(!await deps.enabled())return json(503,{error:'R2 上傳尚未切換'})
  const purpose=req.headers.get('x-media-purpose'),siteId=req.headers.get('x-media-site')||null
  const photoType=req.headers.get('x-media-photo-type')||'unclassified',type=req.headers.get('content-type')||''
  if((purpose!=='site_photo'&&purpose!=='receipt')|| (siteId!==null&&!uuid.test(siteId))||
     (purpose==='site_photo'&&!siteId)||!['before','during','after','acceptance','unclassified'].includes(photoType)||
     (purpose==='receipt'&&photoType!=='unclassified')||!['image/jpeg','image/png','image/webp'].includes(type))return json(400,{error:'照片參數無效'})
  let bytes:Uint8Array
  try{bytes=await boundedBody(req)}catch{return json(413,{error:'照片不得超過 15MB'})}
  if(!validImage(bytes,type))return json(400,{error:'照片格式無效'})
  const photo=await deps.upload({actor,siteId,purpose,photoType,type,bytes})
  return json(200,{photo})
 }catch{return json(503,{error:'檔案上傳未確認，請人工確認後再操作'})}
}
type Rpc=Parameters<typeof uploadVerifiedR2Media>[1]
export async function storeWebMedia(input:Input,rpc:Rpc,register:(row:Record<string,unknown>)=>Promise<unknown>,transport:Parameters<typeof uploadVerifiedR2Media>[2]){
 const {actor,siteId,purpose,photoType,type,bytes}=input
 const result=await uploadVerifiedR2Media({id:crypto.randomUUID(),organizationId:actor.organizationId,actorId:actor.id,siteId,purpose,contentType:type,bytes},rpc,transport)
 // Keep verified object and quota on registration uncertainty; never retry or
 // delete automatically because the database commit may have succeeded.
 return await register({organization_id:actor.organizationId,uploaded_by:actor.id,site_id:siteId,photo_type:photoType,storage_path:result.objectKey,content_type:type,byte_size:result.byteSize,source:purpose==='receipt'?'app-receipt':'app',status:siteId?'linked':'pending'})
}
