import {workspaceRequestHeaders} from '../_shared/request-workspace.ts'
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {createR2} from '../_shared/r2.ts'
import {deleteVerifiedR2Media} from '../_shared/r2_delete.ts'
import {handleR2MediaDelete} from './handler.ts'
const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
Deno.serve(req=>handleR2MediaDelete(req,{
 async authenticate(token){
  const url=Deno.env.get('SUPABASE_URL')!,anon=Deno.env.get('SUPABASE_ANON_KEY')!
  const caller=createClient(url,anon,{auth,global:{headers:{Authorization:'Bearer '+token,...workspaceRequestHeaders(req)}}})
  const {data:{user},error}=await caller.auth.getUser(token)
  if(error||!user)return null
  const admin=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth})
  return {remove:path=>deleteVerifiedR2Media(path,()=>caller.rpc('r2_prepare_web_delete',{p_path:path}),(name,args)=>admin.rpc(name,args),createR2())}
 }
}))
