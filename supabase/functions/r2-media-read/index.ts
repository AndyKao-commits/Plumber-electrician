import {workspaceRequestHeaders} from '../_shared/request-workspace.ts'
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {createR2} from '../_shared/r2.ts'
import {handleR2MediaRead} from './handler.ts'

Deno.serve(req=>handleR2MediaRead(req,{
 async authenticate(token){
  const url=Deno.env.get('SUPABASE_URL'),anon=Deno.env.get('SUPABASE_ANON_KEY')
  if(!url||!anon)throw Error('missing configuration')
  const caller=createClient(url,anon,{
   auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
   global:{headers:{Authorization:'Bearer '+token,...workspaceRequestHeaders(req)}},
  })
  const {data:{user},error}=await caller.auth.getUser(token)
  if(error||!user)return null
  return {async locate(path:string){
   const {data,error}=await caller.rpc('r2_read_locator',{p_path:path})
   if(error)throw Error('locator failed')
   return data
  }}
 },
 async read(key){return createR2().get(key)},
 async sign(key,seconds){
  const r2=createR2()
  const response=await r2.head(key)
  if(!response.ok)throw Error('object unavailable')
  return r2.signedReadUrl(key,seconds)
 },
}))
