// Real Auth and PostgREST with actual media handlers and a disposable byte
// transport. This deliberately does not claim Cloudflare R2 connectivity.
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {handleCanonicalMediaUpload} from '../r2-media-upload/canonical-candidate.ts'
import {handleR2MediaRead} from '../r2-media-read/handler.ts'
import {handleR2MediaDelete} from '../r2-media-delete/handler.ts'
import {deleteVerifiedR2Media} from '../_shared/r2_delete.ts'

function check(value:unknown,label:string):asserts value{if(!value)throw Error(label)}
export async function verifyCanonicalMedia(config:{url:string;anonKey:string;serviceKey:string},input:{
 aToken:string;bToken:string;accountId:string;sessionId:string;bProfile:string;orgA:string;orgB:string;siteA:string;siteB:string
}){
 const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
 const admin=createClient(config.url,config.serviceKey,{auth})
 const scoped=(token:string)=>createClient(config.url,config.anonKey,{auth,global:{headers:{Authorization:'Bearer '+token}}})
 const {aToken,bToken,accountId,sessionId,bProfile,orgA,orgB,siteA,siteB}=input
 const a=scoped(aToken),b=scoped(bToken)
 const objects=new Map<string,{bytes:Uint8Array;type:string}>()
 const puts:string[]=[],reads:string[]=[],removals:string[]=[],signs:string[]=[]
 const transport={
  async put(key:string,bytes:Uint8Array,type:string){puts.push(key);objects.set(key,{bytes:Uint8Array.from(bytes),type});return new Response(null,{status:200})},
  async head(key:string){const o=objects.get(key);return o?new Response(null,{headers:{'content-length':String(o.bytes.length),'content-type':o.type}}):new Response(null,{status:404})},
  async get(key:string){reads.push(key);const o=objects.get(key);return o?new Response(Uint8Array.from(o.bytes),{headers:{'content-length':String(o.bytes.length),'content-type':o.type}}):new Response(null,{status:404})},
  async remove(key:string){removals.push(key);objects.delete(key);return new Response(null,{status:204})}
 }
 const bytes=new Uint8Array([137,80,78,71,13,10,26,10,1,2,3])
 const upload=(token:string,site:string)=>handleCanonicalMediaUpload(new Request('http://localhost/upload',{
  method:'POST',headers:{Authorization:'Bearer '+token,'content-type':'image/png','x-media-purpose':'site_photo','x-media-site':site},body:bytes
 }),config,transport)
 const jsonReq=(token:string,body:unknown)=>new Request('http://localhost/media',{method:'POST',headers:{Authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)})
 async function authenticated(token:string){
  const c=scoped(token),r=await c.auth.getUser(token)
  return r.error||!r.data.user?null:c
 }
 const read=(token:string,paths:string[],action?:string)=>handleR2MediaRead(jsonReq(token,{paths,...(action?{action}:{})}),{
  async authenticate(t){const c=await authenticated(t);return c?{async locate(path){const r=await c.rpc('r2_read_locator',{p_path:path});if(r.error)throw Error('locator');return r.data}}:null},
  async sign(key){signs.push(key);return 'https://example.invalid/synthetic-signed-object'},
  read:transport.get,
 })
 const remove=(token:string,path:string)=>handleR2MediaDelete(jsonReq(token,{path}),{
  async authenticate(t){const c=await authenticated(t);return c?{remove:p=>deleteVerifiedR2Media(p,()=>c.rpc('r2_prepare_web_delete',{p_path:p}),(name,args)=>admin.rpc(name,args),transport)}:null}
 })
 async function usage(c:ReturnType<typeof scoped>,org:string,used:number,reserved=0){
  const r=await c.rpc('current_team_storage_usage')
  check(!r.error&&r.data.organization_id===org&&r.data.used_bytes===String(used)&&r.data.reserved_bytes===String(reserved)&&r.data.quota_bytes==='2000000000','incorrect scoped R2 quota')
 }
 const foreign=await upload(bToken,siteA)
 check(foreign.status!==200&&puts.length===0,'foreign site caused provider write')
 const ra=await upload(aToken,siteA),rb=await upload(bToken,siteB)
 check(ra.ok&&rb.ok,'candidate upload failed: '+ra.status+'/'+rb.status)
 const pa=(await ra.json()).photo,pb=(await rb.json()).photo
 check(pa.organization_id===orgA&&pa.uploaded_by===accountId&&pa.storage_path.startsWith(orgA+'/'+accountId+'/r2/'),'A upload attributed incorrectly')
 check(pb.organization_id===orgB&&pb.uploaded_by===bProfile&&pb.storage_path.startsWith(orgB+'/'+bProfile+'/r2/'),'B upload attributed to Auth root')
 check(puts.length===2&&objects.size===2,'unexpected provider writes')
 await usage(a,orgA,bytes.length);await usage(b,orgB,bytes.length)
 for(const [token,own,other] of [[aToken,pa.storage_path,pb.storage_path],[bToken,pb.storage_path,pa.storage_path]]){
  signs.length=0
  const res=await read(token,[own,other])
  check(res.ok,'media read failed')
  const body=await res.json()
  check(body.files.length===1&&body.files[0].path===own&&signs.length===1&&signs[0]===own,'foreign key signed or own key missing')
  const before=reads.length
  const denied=await read(token,[other],'download')
  check(denied.status===404&&reads.length===before,'foreign download touched provider')
  const good=await read(token,[own],'download')
  check(good.ok&&String(new Uint8Array(await good.arrayBuffer()))===String(bytes),'own bytes not readable')
 }
 const before=removals.length
 check(!(await remove(aToken,pb.storage_path)).ok&&!(await remove(bToken,pb.storage_path)).ok&&removals.length===before,'cross-team or unprepared delete touched provider')
 const prepared=await b.rpc('prepare_construction_photo_delete',{p_ids:[pb.id]})
 check(!prepared.error,'B media prepare failed: '+(prepared.error?.code??''))
 const intent=await b.from('photo_uploads').select('deletion_requested_by').eq('id',pb.id).single()
 check(!intent.error&&intent.data.deletion_requested_by===bProfile,'delete intent attributed to wrong profile')
 check(!(await remove(aToken,pb.storage_path)).ok&&removals.length===before,'A used B prepared delete')
 check((await remove(bToken,pb.storage_path)).ok&&removals.length===before+1&&removals[before]===pb.storage_path&&!objects.has(pb.storage_path)&&objects.has(pa.storage_path),'B delete affected wrong object')
 const confirmed=await b.rpc('confirm_construction_photo_delete',{p_ids:[pb.id]})
 check(!confirmed.error&&confirmed.data===1,'verified B delete not confirmed')
 await usage(a,orgA,bytes.length);await usage(b,orgB,0)
 // Service reservation cannot be used with a different scope, nor called by
 // authenticated clients. A full-size synthetic reservation consumes quota
 // without allocating a 2GB buffer or calling any provider.
 const args={p_account:accountId,p_session:sessionId,p_aal:'aal1',p_id:crypto.randomUUID(),p_org:orgB,p_actor:bProfile,p_site:siteB,p_purpose:'site_photo',p_bytes:2_000_000_000,p_type:'image/png',p_sha256:'a'.repeat(64)}
 check((await b.rpc('candidate_reserve_web_media',args)).error,'authenticated caller has service reservation access')
 check((await admin.rpc('candidate_reserve_web_media',{...args,p_org:orgA,p_actor:accountId,p_site:siteA})).error,'service scope substitution accepted')
 check((await admin.rpc('candidate_reserve_web_media',{...args,p_aal:'aal2'})).error,'incorrect assurance accepted')
 const full=await admin.rpc('candidate_reserve_web_media',args)
 check(!full.error&&full.data?.state==='reserved','full synthetic quota reservation failed')
 await usage(b,orgB,0,2_000_000_000)
 check(!(await upload(bToken,siteB)).ok&&puts.length===2,'over-quota upload reached provider')
 check((await upload(aToken,siteA)).ok&&puts.length===3,'B quota blocked A')
 await usage(a,orgA,bytes.length*2)
}
