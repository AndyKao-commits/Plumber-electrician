import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {createR2} from '../_shared/r2.ts'
import {handleR2MediaUpload,storeWebMedia} from './handler.ts'
import {handleCanonicalMediaUpload} from './canonical-candidate.ts'
import {canonicalRuntimeReady,workspaceRuntime} from '../_shared/workspace-runtime.ts'
const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
Deno.serve(async req=>{
 const mode=workspaceRuntime(Deno.env.get('WORKSPACE_IDENTITY_CONTRACT'))
 const unavailable=()=>new Response(JSON.stringify({error:'照片儲存尚未就緒'}),{status:503,headers:{'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*'}})
 if(mode==='blocked')return unavailable()
 if(mode==='canonical'){
  try{
   const url=Deno.env.get('SUPABASE_URL')??'',anonKey=Deno.env.get('SUPABASE_ANON_KEY')??'',serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??''
   if(!url||!anonKey||!serviceKey)return unavailable()
   const admin=createClient(url,serviceKey,{auth})
   if(!await canonicalRuntimeReady(()=>admin.rpc('candidate_runtime_contract')))return unavailable()
   return await handleCanonicalMediaUpload(req,{url,anonKey,serviceKey},createR2())
  }catch{return unavailable()}
 }
 return handleR2MediaUpload(req,{
 async enabled(){
  const admin=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth})
  const {data,error}=await admin.rpc('r2_media_mode')
  return !error&&data==='r2'
 },
 async authenticate(token){
  const url=Deno.env.get('SUPABASE_URL')!,anon=Deno.env.get('SUPABASE_ANON_KEY')!
  const caller=createClient(url,anon,{auth,global:{headers:{Authorization:'Bearer '+token}}})
  const {data:{user},error}=await caller.auth.getUser(token)
  if(error||!user)return null
  const {data:profile,error:profileError}=await caller.from('profiles').select('id,organization_id,account_status,must_change_password').eq('id',user.id).maybeSingle()
  if(profileError||!profile||profile.account_status!=='active'||profile.must_change_password)return null
  return {id:user.id,organizationId:profile.organization_id}
 },
 async upload(input){
  const admin=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth})
  return storeWebMedia(input,(name,args)=>admin.rpc(name,args),async row=>{
   const {data,error}=await admin.from('photo_uploads').insert(row).select('id,organization_id,uploaded_by,site_id,photo_type,storage_path,content_type,byte_size,source,status,created_at').single()
   if(error||!data)throw Error('registration unconfirmed')
   return data
  },createR2())
 }
 })
})
