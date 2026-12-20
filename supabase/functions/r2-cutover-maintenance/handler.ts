import {digestBytes} from '../_shared/r2_legacy_copy.ts'
type Source={source_id:string;source_version:string;source_name:string;source_updated_at:string;byte_size:number;content_type:string;sha256:string;object_key:string;source_present:boolean}
type Inventory={mode:'frozen'|'migrating';sources:Source[]}
type Deps={inventory():Promise<Inventory>;readR2(key:string):Promise<Response>;readSource(path:string):Promise<Blob>;removeSource(path:string):Promise<void>}
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
function validate(s:Source){
 const p=s.source_name.split('/')
 if(!uuid.test(s.source_id)||!uuid.test(p[0])||!uuid.test(p[1])||p.length<3||p.some(x=>!x||x==='.'||x==='..'||/[\\\u0000-\u001f\u007f]/.test(x))||
 !s.source_version||!s.source_updated_at||!Number.isSafeInteger(s.byte_size)||s.byte_size<1||s.byte_size>15*1024*1024||
 !/^[a-f0-9]{64}$/.test(s.sha256)||s.object_key!==p[0]+'/'+p[1]+'/legacy/'+s.source_id+'/'+s.sha256||typeof s.source_present!=='boolean')throw Error('invalid inventory')
}
async function check(s:Source,d:Deps){
 validate(s)
 const response=await d.readR2(s.object_key)
 if(!response.ok||response.headers.get('content-length')!==String(s.byte_size)||response.headers.get('content-type')!==s.content_type)throw Error('R2 headers mismatch')
 const bytes=new Uint8Array(await response.arrayBuffer())
 if(bytes.length!==s.byte_size||await digestBytes(bytes)!==s.sha256)throw Error('R2 hash mismatch')
 if(s.source_present){
  const source=await d.readSource(s.source_name)
  if(source.size!==s.byte_size||await digestBytes(new Uint8Array(await source.arrayBuffer()))!==s.sha256)throw Error('source hash mismatch')
 }
}
export async function runCutover(deps:Deps,action:'verify'|'remove'){
 const inv=await deps.inventory()
 if(!['frozen','migrating'].includes(inv.mode)||!Array.isArray(inv.sources)||inv.sources.length>100||
 new Set(inv.sources.map(s=>s.source_name)).size!==inv.sources.length)throw Error('invalid inventory')
 if(action==='remove'&&inv.mode!=='migrating')throw Error('not activated')
 if(inv.mode==='frozen'&&inv.sources.some(s=>!s.source_present))throw Error('source missing')
 for(const s of inv.sources)await check(s,deps)
 let removed=0
 if(action==='remove'){
  for(const original of inv.sources.filter(s=>s.source_present)){
   const latest=await deps.inventory()
   const s=latest.sources.find(x=>x.source_name===original.source_name)
   if(latest.mode!=='migrating'||!s||JSON.stringify(s)!==JSON.stringify(original))throw Error('source snapshot changed')
   await check(s,deps)
   await deps.removeSource(s.source_name)
   const after=await deps.inventory()
   const remaining=after.sources.find(x=>x.source_name===s.source_name)
   if(!remaining||remaining.source_present||remaining.object_key!==s.object_key)throw Error('source removal unconfirmed')
   await check(remaining,deps)
   removed++
  }
 }
 return {verified:inv.sources.length,removed,totalBytes:inv.sources.reduce((sum,s)=>sum+s.byte_size,0)}
}
// Operator secret is injected only for the temporary deployed instance; the
// checked-in build is intentionally disabled. Never log or return secrets.
export async function handleCutover(req:Request,expectedHash:string,deps:Deps){
 const json=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})
 if(req.method!=='POST')return json(405,{error:'method'})
 const token=req.headers.get('x-cutover-token')??''
 if(!/^[a-f0-9]{64}$/.test(expectedHash)||! /^[a-f0-9]{64}$/.test(token)||await digestBytes(new TextEncoder().encode(token))!==expectedHash)return json(401,{error:'unauthorized'})
 try{
  const action=req.headers.get('x-cutover-action')
  if(action!=='verify'&&action!=='remove')return json(400,{error:'invalid action'})
  return json(200,await runCutover(deps,action))
 }catch{return json(503,{error:'cutover verification failed; stop and inspect'})}
}
