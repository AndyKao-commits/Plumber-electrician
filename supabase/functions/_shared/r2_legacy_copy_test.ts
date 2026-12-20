import {copyLegacyMedia} from './r2_legacy_copy.ts'
const source={id:'a0000000-0000-4000-8000-000000000001',name:'b0000000-0000-4000-8000-000000000001/c0000000-0000-4000-8000-000000000001/a.png',version:'v1',bytes:3,content_type:'image/png'}
function assert(x:unknown){if(!x)throw Error('assertion failed')}
async function rejects(fn:()=>Promise<unknown>){try{await fn()}catch{return}throw Error('expected rejection')}
const body=(a=[1,2,3])=>new Response(new Uint8Array(a),{headers:{'content-type':'image/png'}})
function fixture(){
 const calls:string[]=[]
 const download=async()=>{calls.push('source');return body()}
 const r2={
  put:async()=>{calls.push('put');return new Response(null,{status:200})},
  head:async()=>{calls.push('head');return new Response(null,{headers:{'content-length':'3','content-type':'image/png'}})},
  get:async()=>{calls.push('get');return body()},
 }
 return {calls,download,r2}
}
Deno.test('verified copy requires both full reads and stable source',async()=>{
 const f=fixture(),r=await copyLegacyMedia(source,f.download,f.r2)
 assert(r.byte_size===3&&r.object_key.includes('/legacy/'+source.id+'/')&&r.sha256.length===64)
 assert(f.calls.join(',')==='source,put,head,get,source')
})
Deno.test('conditional collision verifies identical bytes',async()=>{
 const f=fixture();f.r2.put=async()=>new Response(null,{status:412})
 assert((await copyLegacyMedia(source,f.download,f.r2)).byte_size===3)
 f.r2.get=async()=>body([3,2,1]);await rejects(()=>copyLegacyMedia(source,f.download,f.r2))
})
Deno.test('rejects source path traversal and unsupported type before any operation',async()=>{
 const f=fixture();for(const s of [{...source,name:source.name+'/..'},{...source,content_type:'text/html'},{...source,bytes:15728641}]) await rejects(()=>copyLegacyMedia(s,f.download,f.r2))
 assert(f.calls.length===0)
})
Deno.test('source changed during transfer is not certified',async()=>{
 const f=fixture();let n=0;await rejects(()=>copyLegacyMedia(source,async()=>body(++n===1?[1,2,3]:[1,2,4]),f.r2))
})
Deno.test('ambiguous PUT is not retried or certified',async()=>{
 const f=fixture();f.r2.put=async()=>new Response(null,{status:503})
 await rejects(()=>copyLegacyMedia(source,f.download,f.r2));assert(f.calls.join(',')==='source')
})
Deno.test('destination size and digest verified independently',async()=>{
 const f=fixture();f.r2.get=async()=>body([1,2,3,4]);await rejects(()=>copyLegacyMedia(source,f.download,f.r2))
 f.r2.get=async()=>body([1,2,4]);await rejects(()=>copyLegacyMedia(source,f.download,f.r2))
})
