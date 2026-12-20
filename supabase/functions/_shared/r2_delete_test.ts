import {deleteVerifiedR2Media} from './r2_delete.ts'
const org='a0000000-0000-4000-8000-000000000001',actor='b0000000-0000-4000-8000-000000000001',id='c0000000-0000-4000-8000-000000000001'
const path=org+'/'+actor+'/r2/'+id
const row={id,organization_id:org,object_key:path,state:'delete_pending'}
function assert(x:unknown){if(!x)throw Error('assertion failed')}
async function rejects(fn:()=>Promise<unknown>){try{await fn()}catch{return}throw Error('expected rejection')}
function fixture(opts:{head?:number;remove?:number;intent?:unknown;error?:boolean;release?:boolean}={}){
 const calls:string[]=[]
 const prepare=async()=>{calls.push('prepare');return {data:opts.intent??row,error:opts.error?{}:null}}
 const rpc=async(name:string,args:Record<string,unknown>)=>{calls.push('release');assert(name==='r2_transition_media'&&args.p_id===id&&args.p_org===org&&args.p_action==='confirm_deleted'&&args.p_confirmed_missing===true);return {data:{...row,state:opts.release===false?'delete_pending':'released'},error:null}}
 const transport={remove:async(key:string)=>{calls.push('remove');assert(key===path);return new Response(null,{status:opts.remove??204})},head:async(key:string)=>{calls.push('head');assert(key===path);return new Response(null,{status:opts.head??404})}}
 return {calls,run:()=>deleteVerifiedR2Media(path,prepare,rpc,transport),prepare,rpc,transport}
}
Deno.test('prepared exact object, DELETE and HEAD 404 then release',async()=>{const f=fixture();assert(await f.run()===path);assert(f.calls.join(',')==='prepare,remove,head,release')})
Deno.test('invalid or foreign key never reaches transport',async()=>{const f=fixture({intent:{...row,organization_id:actor}});await rejects(f.run);assert(f.calls.join(',')==='prepare');await rejects(()=>deleteVerifiedR2Media(org+'/'+actor+'/old.jpg',f.prepare,f.rpc,f.transport));assert(f.calls.join(',')==='prepare,prepare')})
Deno.test('missing intent or denied request never deletes',async()=>{const f=fixture({error:true});await rejects(f.run);assert(f.calls.join(',')==='prepare')})
Deno.test('failed delete or HEAD non-404 never releases quota',async()=>{
 for(const opts of [{remove:500},{head:200},{head:403},{head:503}]){
  const f=fixture(opts);await rejects(f.run);assert(!f.calls.includes('release'));assert(f.calls.filter(x=>x==='remove').length===1)
 }
})
Deno.test('uncertain release is not retried or reported as success',async()=>{const f=fixture({release:false});await rejects(f.run);assert(f.calls.join(',')==='prepare,remove,head,release')})

Deno.test('activated legacy alias deletes only the verified physical key',async()=>{
 const logical=org+'/'+actor+'/old.png',key=org+'/'+actor+'/legacy/'+id+'/'+ 'a'.repeat(64)
 const intent={...row,object_key:key,path:logical,source_version:'version'}
 let released=0
 const transport={remove:async(k:string)=>{assert(k===key);return new Response(null,{status:204})},head:async(k:string)=>{assert(k===key);return new Response(null,{status:404})}}
 const result=await deleteVerifiedR2Media(logical,async()=>({data:intent,error:null}),async(name,args)=>{assert(name==='r2_confirm_alias_deleted'&&args.p_path===logical&&args.p_key===key&&args.p_version==='version');released++;return {data:{...intent,state:'released'},error:null}},transport)
 assert(result===logical&&released===1)
})
