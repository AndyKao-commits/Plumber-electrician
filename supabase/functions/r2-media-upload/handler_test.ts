import {handleR2MediaUpload,type UploadDeps} from './handler.ts'
const id='00000000-0000-0000-0000-000000000001'
const org='00000000-0000-0000-0000-000000000002'
const site='00000000-0000-0000-0000-000000000003'
const image=new Uint8Array([255,216,255,217])
function assert(v:unknown){if(!v)throw Error('assertion failed')}
function request(overrides:Record<string,string>={},bytes=image){
 return new Request('https://test.invalid',{method:'POST',headers:{authorization:'Bearer valid','content-type':'image/jpeg','x-media-purpose':'site_photo','x-media-site':site,...overrides},body:bytes})
}
function deps(overrides:Partial<UploadDeps>={}):UploadDeps{return {authenticate:async()=>({id,organizationId:org}),enabled:()=>true,upload:async input=>({actor:input.actor,site:input.siteId}),...overrides}}
Deno.test('disabled, unauthenticated and malformed requests never write',async()=>{
 let count=0
 const d=deps({upload:async()=>{count++;return {}}})
 assert((await handleR2MediaUpload(request({authorization:''}),d)).status===401)
 assert((await handleR2MediaUpload(request(),{...d,authenticate:async()=>null})).status===401)
 assert((await handleR2MediaUpload(request(),{...d,enabled:()=>false})).status===503)
 assert((await handleR2MediaUpload(request({'x-media-site':''}),d)).status===400)
 assert((await handleR2MediaUpload(request({},new Uint8Array([1,2,3,4])),d)).status===400)
 assert((await handleR2MediaUpload(request({'content-length':String(16*1024*1024)}),d)).status===413)
 assert(count===0)
})
Deno.test('authenticated actor is authoritative, receipt can be unassigned',async()=>{
 const response=await handleR2MediaUpload(request({'x-media-purpose':'receipt','x-media-site':'','x-media-actor':'attacker'}),deps())
 const data=await response.json()
 assert(response.status===200&&data.photo.actor.id===id&&data.photo.actor.organizationId===org&&data.photo.site===null)
})
Deno.test('registration or network uncertainty reports failure without retry',async()=>{
 let count=0
 const response=await handleR2MediaUpload(request(),deps({upload:async()=>{count++;throw Error('failed')}}))
 assert(response.status===503&&count===1)
})
