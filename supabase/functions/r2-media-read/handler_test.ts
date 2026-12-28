import {handleR2MediaRead} from './handler.ts'
const owner='a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000001/'
const path=owner+'r2/c0000000-0000-4000-8000-000000000001'
const legacy=owner+'old.png'
const legacyKey=owner+'legacy/c0000000-0000-4000-8000-000000000002/'+'a'.repeat(64)
function assert(x:unknown){if(!x)throw Error('assertion failed')}
function request(paths:unknown, includeAuth=true){return new Request('https://example.invalid',{method:'POST',headers:includeAuth?{Authorization:'Bearer verified-token'}:{},body:JSON.stringify({paths})})}
function fixture(mapping:Record<string,unknown>={},authenticated=true){
 const calls:string[]=[]
 return {calls,deps:{
  authenticate:async(token:string)=>{calls.push('auth');assert(token==='verified-token');return authenticated?{locate:async(p:string)=>{calls.push('locate:'+p);return mapping[p]??null}}:null},
  sign:async(key:string,seconds:number)=>{calls.push('sign:'+key);assert(seconds===300);return 'https://private.invalid/signed'}
 }}
}
Deno.test('missing or invalid auth never looks up or signs',async()=>{
 const a=fixture(), b=fixture({},false)
 assert((await handleR2MediaRead(request([path],false),a.deps)).status===401&&a.calls.length===0)
 assert((await handleR2MediaRead(request([path]),b.deps)).status===401&&b.calls.join()==='auth')
})
Deno.test('caller locator controls all signing, includes legacy logical alias',async()=>{
 const f=fixture({[path]:{path,object_key:path},[legacy]:{path:legacy,object_key:legacyKey}})
 const r=await handleR2MediaRead(request([path,legacy]),f.deps),j=await r.json()
 assert(r.status===200&&r.headers.get('cache-control')==='no-store'&&j.files.length===2&&j.expiresIn===300)
 assert(f.calls.includes('sign:'+path)&&f.calls.includes('sign:'+legacyKey))
 assert(!('object_key' in j.files[0]))
})
Deno.test('unauthorized/missing path omitted, no physical key signing',async()=>{
 const f=fixture()
 const r=await handleR2MediaRead(request([path]),f.deps)
 assert(r.status===200&&(await r.json()).files.length===0&&!f.calls.some(x=>x.startsWith('sign:')))
})
Deno.test('wrong tenant, wrong actor, wrong R2 key, wrong path deny before any signing',async()=>{
 for(const wrong of [{path,object_key:path.replace(owner[0],'f')},{path,object_key:path.replace('/b000','/f000')},{path,object_key:legacyKey},{path:legacy,object_key:path}]){
  const f=fixture({[path]:wrong})
  assert((await handleR2MediaRead(request([path]),f.deps)).status===503&&!f.calls.some(x=>x.startsWith('sign:')))
 }
})
Deno.test('invalid paths, duplicate batches, oversize payload denied before lookup',async()=>{
 for(const invalid of [[owner+'../x'],[path,path],Array(26).fill(path),['a'.repeat(33000)]]){
  const f=fixture()
  assert((await handleR2MediaRead(request(invalid),f.deps)).status===400&&f.calls.join()==='auth')
 }
})
Deno.test('sign failure has redacted response and cannot return partial links',async()=>{
 const f=fixture({[path]:{path,object_key:path}})
 f.deps.sign=async()=>{throw Error('secret-error-text')}
 const r=await handleR2MediaRead(request([path]),f.deps)
 assert(r.status===503&&!(await r.text()).includes('secret-error-text'))
})

Deno.test('download requires a single authorized logical path and returns binary',async()=>{
 const path='a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000001/r2/c0000000-0000-4000-8000-000000000001'
 let reads=0
 const deps={
  authenticate:async()=>({locate:async(p:string)=>p===path?{path:p,object_key:p}:null}),
  sign:async()=>{throw Error('download cannot sign')},
  read:async()=>{reads++;return new Response(new Uint8Array([1,2,3]),{headers:{'content-length':'3'}})}
 }
 const req=(paths:string[])=>new Request('https://example.invalid',{method:'POST',headers:{authorization:'Bearer valid'},body:JSON.stringify({paths,action:'download'})})
 const good=await handleR2MediaRead(req([path]),deps)
 if(good.status!==200||good.headers.get('content-type')!=='application/octet-stream'||(await good.arrayBuffer()).byteLength!==3)throw Error('binary response invalid')
 const denied=await handleR2MediaRead(req([path.replace(/1$/,'2')]),deps)
 if(denied.status!==404||reads!==1)throw Error('unauthorized read')
})

Deno.test('mixed-team batch signs only caller-authorized entries',async()=>{
 const foreign=path.replace(/^a0000000-0000-4000-8000-000000000001/,'a0000000-0000-4000-8000-000000000002')
 const f=fixture({[path]:{path,object_key:path}})
 const r=await handleR2MediaRead(request([foreign,path]),f.deps)
 const j=await r.json()
 assert(r.status===200&&j.files.length===1&&j.files[0].path===path)
 assert(f.calls.includes('locate:'+foreign)&&f.calls.filter(x=>x.startsWith('sign:')).join()==='sign:'+path)
})
