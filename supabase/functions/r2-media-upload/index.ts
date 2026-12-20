import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {createR2} from '../_shared/r2.ts'
import {handleR2MediaUpload,storeWebMedia} from './handler.ts'
const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
Deno.serve(req=>handleR2MediaUpload(req,{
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
}))
