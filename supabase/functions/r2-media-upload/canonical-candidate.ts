// Candidate adapter: production entrypoint requires explicit contract and DB readiness.
// One dependency closure per request; never use a mutable global actor.
import {workspaceRequestHeaders} from '../_shared/request-workspace.ts'
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {createCanonicalAuthAdapter} from '../workspace-session/canonical-adapter.ts'
import {handleR2MediaUpload,storeWebMedia} from './handler.ts'

type Transport=Parameters<typeof storeWebMedia>[3]
export function handleCanonicalMediaUpload(req:Request,config:{url:string;anonKey:string;serviceKey:string},transport:Transport){
 const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
 const admin=createClient(config.url,config.serviceKey,{auth,global:{headers:workspaceRequestHeaders(req)}})
 const verifier=createCanonicalAuthAdapter({...config,reauthPassword:''})
 let principal:Awaited<ReturnType<typeof verifier.verifyIdentity>>=null
 return handleR2MediaUpload(req,{
  async enabled(){
   const {data,error}=await admin.rpc('r2_media_mode')
   return !error&&data==='r2'
  },
  async authenticate(token){
   principal=await verifier.verifyIdentity(token)
   if(!principal)return null
   const caller=createClient(config.url,config.anonKey,{auth,global:{headers:{Authorization:'Bearer '+token,...workspaceRequestHeaders(req)}}})
   const {data,error}=await caller.rpc('candidate_current_workspace')
   if(error||!data||data.account_id!==principal.accountId||typeof data.profile_id!=='string'||typeof data.organization_id!=='string')return null
   return {id:data.profile_id,organizationId:data.organization_id}
  },
  async upload(input){
   const source=principal
   if(!source)throw Error('missing verified source')
   return storeWebMedia(input,(name,args)=>name==='r2_reserve_media'
    ?admin.rpc('candidate_reserve_web_media',{...args,p_account:source.accountId,p_session:source.sessionId,p_aal:source.assurance})
    :admin.rpc(name,args),async row=>{
     const {data,error}=await admin.from('photo_uploads').insert(row).select('id,organization_id,uploaded_by,site_id,photo_type,storage_path,content_type,byte_size,source,status,created_at').single()
     if(error||!data)throw Error('registration unconfirmed')
     return data
    },transport)
  }
 })
}
