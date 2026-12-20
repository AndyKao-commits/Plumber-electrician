import { uploadVerifiedR2Media } from './r2_upload.ts'
function assert(x:unknown){if(!x)throw Error('assertion failed')}
async function rejects(fn:()=>Promise<unknown>){try{await fn()}catch{return}throw Error('expected rejection')}
const input={id:'a0000000-0000-4000-8000-000000000001',organizationId:'b0000000-0000-4000-8000-000000000001',actorId:'c0000000-0000-4000-8000-000000000001',siteId:null,purpose:'receipt' as const,contentType:'image/jpeg',bytes:new Uint8Array([1,2,3])}
function fixture(){
  const calls:string[]=[]
  let row:Record<string,unknown>={}
  const rpc=async(name:string,p:Record<string,unknown>)=>{
    calls.push(name==='r2_reserve_media'?'reserve':String(p.p_action))
    if(name==='r2_reserve_media')row={id:p.p_id,organization_id:p.p_org,actor_id:p.p_actor,site_id:p.p_site,purpose:p.p_purpose,object_key:p.p_org+'/'+String(p.p_actor)+'/r2/'+p.p_id,byte_size:p.p_bytes,sha256:p.p_sha256,content_type:p.p_type,state:'reserved'}
    else row={...row,state:p.p_action==='claim'?'writing':'stored'}
    return {data:row,error:null}
  }
  const transport={
    put:async()=>{calls.push('put');return new Response(null,{status:200})},
    head:async()=>{calls.push('head');return new Response(null,{headers:{'content-length':'3','content-type':'image/jpeg'}})},
    get:async()=>{calls.push('get');return new Response(input.bytes)},
  }
  return {calls,rpc,transport}
}
Deno.test('reserve then single claim then conditional transport and verify stored bytes',async()=>{
  const f=fixture()
  const r=await uploadVerifiedR2Media(input,f.rpc,f.transport)
  assert(r.byteSize===3&&r.objectKey===input.organizationId+'/'+input.actorId+'/r2/'+input.id)
  assert(f.calls.join(',')==='reserve,claim,put,head,get,stored')
})
Deno.test('quota rejection never reaches object storage',async()=>{
  const f=fixture()
  await rejects(()=>uploadVerifiedR2Media(input,async()=>({data:null,error:'quota'}),f.transport))
  assert(f.calls.length===0)
})
Deno.test('foreign team or modified key from ledger is rejected before PUT',async()=>{
  const f=fixture()
  await rejects(()=>uploadVerifiedR2Media(input,async(n,p)=>{
    const r=await f.rpc(n,p);return {...r,data:{...r.data,organization_id:'other'}}
  },f.transport))
  assert(f.calls.join(',')==='reserve')
})
Deno.test('duplicate claim is not automatically retried or written',async()=>{
  const f=fixture()
  await rejects(()=>uploadVerifiedR2Media(input,async(n,p)=>
    p.p_action==='claim'?{data:null,error:'claimed'}:f.rpc(n,p),f.transport))
  assert(f.calls.join(',')==='reserve')
})
Deno.test('unknown PUT result preserves charged writing state, no retry or cancel',async()=>{
  const f=fixture()
  f.transport.put=async()=>{f.calls.push('put');throw Error('timeout')}
  await rejects(()=>uploadVerifiedR2Media(input,f.rpc,f.transport))
  assert(f.calls.join(',')==='reserve,claim,put')
})
Deno.test('bad HEAD length preserves writing state without read or finalize',async()=>{
  const f=fixture()
  f.transport.head=async()=>{f.calls.push('head');return new Response(null,{headers:{'content-length':'4','content-type':'image/jpeg'}})}
  await rejects(()=>uploadVerifiedR2Media(input,f.rpc,f.transport))
  assert(f.calls.join(',')==='reserve,claim,put,head')
})
Deno.test('same size but wrong content cannot finalize',async()=>{
  const f=fixture()
  f.transport.get=async()=>{f.calls.push('get');return new Response(new Uint8Array([1,2,4]))}
  await rejects(()=>uploadVerifiedR2Media(input,f.rpc,f.transport))
  assert(f.calls.join(',')==='reserve,claim,put,head,get')
})
Deno.test('oversize provider response cannot finalize',async()=>{
  const f=fixture()
  f.transport.get=async()=>new Response(new Uint8Array([1,2,3,4]))
  await rejects(()=>uploadVerifiedR2Media(input,f.rpc,f.transport))
  assert(!f.calls.includes('stored'))
})
