import {runCutover,handleCutover} from './handler.ts'
import {digestBytes} from '../_shared/r2_legacy_copy.ts'
const bytes=new Uint8Array([1,2,3])
function assert(v:unknown){if(!v)throw Error('assertion failed')}
async function rejects(fn:()=>Promise<unknown>){try{await fn()}catch{return}throw Error('expected rejection')}
async function fixture(mode:'frozen'|'migrating'='migrating',bad=false){
 const org='a0000000-0000-4000-8000-000000000001',actor='b0000000-0000-4000-8000-000000000001',id='c0000000-0000-4000-8000-000000000001',sha=await digestBytes(bytes)
 const s={source_id:id,source_version:'v',source_name:org+'/'+actor+'/old.png',source_updated_at:'date',byte_size:3,content_type:'image/png',sha256:sha,object_key:org+'/'+actor+'/legacy/'+id+'/'+sha,source_present:true}
 let removes=0
 const deps={inventory:async()=>({mode,sources:[{...s}]}),readR2:async()=>new Response(bad?new Uint8Array([1,2,4]):bytes,{headers:{'content-type':'image/png','content-length':'3'}}),readSource:async()=>new Blob([bytes]),removeSource:async(path:string)=>{assert(path===s.source_name);s.source_present=false;removes++}}
 return {deps,count:()=>removes}
}
Deno.test('verify all then remove only active verified originals',async()=>{const f=await fixture();assert((await runCutover(f.deps,'verify')).verified===1&&f.count()===0);assert((await runCutover(f.deps,'remove')).removed===1&&f.count()===1)})
Deno.test('frozen mode cannot remove; hash mismatch cannot remove',async()=>{for(const f of [await fixture('frozen'),await fixture('migrating',true)]){await rejects(()=>runCutover(f.deps,'remove'));assert(f.count()===0)}})
Deno.test('checked-in operator endpoint disabled and invalid token never deletes',async()=>{const f=await fixture();const r=await handleCutover(new Request('https://test.invalid',{method:'POST',headers:{'x-cutover-token':'a'.repeat(64),'x-cutover-action':'remove'}}),'DISABLED',f.deps);assert(r.status===401&&f.count()===0)})
