import {runWorkspaceClosureR2Batch} from './worker.ts'
const request='a0000000-0000-4000-8000-000000000001',lease='b0000000-0000-4000-8000-000000000001'
function assert(v:unknown){if(!v)throw Error('assertion failed')}
async function rejects(fn:()=>Promise<unknown>){try{await fn()}catch{return}throw Error('expected rejection')}
function fixture(opts:{remove?:number;head?:number;claim?:unknown;recordError?:boolean}={}){
 const calls:string[]=[]
 const claim=opts.claim??{request_id:request,lease_token:lease,objects:[{kind:'media',object_key:'org/object',logical_path:'org/object',attempts:1}]}
 const rpc=async(name:string,args:Record<string,unknown>)=>{calls.push(name);if(name==='candidate_prepare_workspace_closure_objects')return {data:{request_id:request},error:null};if(name==='candidate_claim_workspace_closure_objects')return {data:claim,error:null};assert(name==='candidate_record_workspace_object_deleted'&&args.p_lease===lease&&args.p_object_key==='org/object'&&args.p_receipt==='r2-delete-204-head-404');return {data:opts.recordError?null:{deleted:1},error:opts.recordError?{}:null}}
 const transport={remove:async(key:string)=>{calls.push('remove:'+key);return new Response(null,{status:opts.remove??204})},head:async(key:string)=>{calls.push('head:'+key);return new Response(null,{status:opts.head??404})}}
 return {calls,run:()=>runWorkspaceClosureR2Batch(request,rpc,transport,10)}
}
Deno.test('deletes, verifies absence, then records exact leased receipt',async()=>{const f=fixture();const r=await f.run();assert(r.processed===1&&f.calls.join(',')==='candidate_prepare_workspace_closure_objects,candidate_claim_workspace_closure_objects,remove:org/object,head:org/object,candidate_record_workspace_object_deleted')})
Deno.test('uncertain DELETE or HEAD never records receipt or retries',async()=>{for(const o of [{remove:500},{head:200},{head:403}]){const f=fixture(o);await rejects(f.run);assert(!f.calls.includes('candidate_record_workspace_object_deleted')&&f.calls.filter(x=>x.startsWith('remove:')).length===1)}})
Deno.test('receipt failure is not reported as success',async()=>{const f=fixture({recordError:true});await rejects(f.run);assert(f.calls.at(-1)==='candidate_record_workspace_object_deleted')})
Deno.test('malformed or oversized claims never reach R2',async()=>{for(const claim of [{request_id:request,lease_token:'bad',objects:[]},{request_id:request,lease_token:lease,objects:[{kind:'other',object_key:'x',logical_path:'x',attempts:1}]},{request_id:request,lease_token:lease,objects:Array(11).fill({kind:'media',object_key:'x',logical_path:'x',attempts:1})}]){const f=fixture({claim});await rejects(f.run);assert(!f.calls.some(x=>x.startsWith('remove:')))}})

Deno.test('duplicate physical keys across kinds reject the entire batch before any deletion',async()=>{
 const object={kind:'media',object_key:'org/object',logical_path:'org/object',attempts:1}
 const f=fixture({claim:{request_id:request,lease_token:lease,objects:[object,{...object,kind:'legacy'}]}})
 await rejects(f.run)
 assert(f.calls.join(',')==='candidate_prepare_workspace_closure_objects,candidate_claim_workspace_closure_objects')
})
