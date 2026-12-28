// The browser never selects an Auth subject by id. Only the trusted database
// resolver can select a subject for a validated human account and workspace.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import { parseWorkspaceAction, isWorkspaceTarget } from './protocol.ts'
import {canonicalHttpsOrigin,canonicalRuntimeReady,workspaceRuntime} from '../_shared/workspace-runtime.ts'
import {createCanonicalSwitchHandler} from './canonical-http.ts'

const headers = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {status,headers})
const denied = () => json({error:'無法確認團隊操作權限'},403)

Deno.serve(async req => {
  const runtime=workspaceRuntime(Deno.env.get('WORKSPACE_IDENTITY_CONTRACT'))
  if(runtime==='blocked')return json({error:'團隊服務尚未就緒'},503)
  if(runtime==='canonical'){
    const url=Deno.env.get('SUPABASE_URL')??'',anonKey=Deno.env.get('SUPABASE_ANON_KEY')??'',serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??''
    const allowedOrigin=canonicalHttpsOrigin(Deno.env.get('APP_BASE_URL'))
    if(!url||!anonKey||!serviceKey||!allowedOrigin)return json({error:'團隊服務尚未就緒'},503)
    const admin=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})
    if(!await canonicalRuntimeReady(()=>admin.rpc('candidate_runtime_contract')))return json({error:'團隊服務尚未就緒'},503)
    return createCanonicalSwitchHandler({url,anonKey,serviceKey,allowedOrigin})(req)
  }
  if (req.method === 'OPTIONS') return new Response(null,{status:204,headers})
  if (req.method !== 'POST') return json({error:'method not allowed'},405)
  const authHeader=req.headers.get('Authorization') ?? ''
  if (!authHeader.startsWith('Bearer ')) return json({error:'尚未登入'},401)
  const url=Deno.env.get('SUPABASE_URL') ?? ''
  const anon=Deno.env.get('SUPABASE_ANON_KEY') ?? ''
  const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  if (!url || !anon || !key) return json({error:'團隊服務尚未設定'},503)
  const authOptions={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
  const caller=createClient(url,anon,{auth:authOptions,global:{headers:{Authorization:authHeader}}})
  const admin=createClient(url,key,{auth:authOptions})
  try {
    const {data:{user},error:authError}=await caller.auth.getUser()
    if (authError || !user) return json({error:'登入已失效'},401)
    const action=parseWorkspaceAction(await req.json())
    if (!action) return json({error:'無效的團隊操作'},400)
    if (action.action==='join' || action.action==='create') {
      // Reject inactive/unverified source accounts before a server-only identity
      // is created. Provisioning also checks membership/expiry under row locks.
      const {error:preflightError}=await admin.rpc('workspace_prepare_actor',{
        p_source:user.id,p_invite:action.action==='join'?action.code:null,
        p_name:action.action==='create'?action.name:null,
      })
      if(preflightError) return json({error:preflightError.code==='23505'?
        '每個帳號最多擁有一個團隊、加入一個其他團隊':'邀請已失效或無權操作'},400)
      const email='w-'+crypto.randomUUID()+'@workspace.eg.local'
      const password=crypto.randomUUID()+crypto.randomUUID()
      const {data:created,error:createError}=await admin.auth.admin.createUser({
        email,password,email_confirm:true,
        app_metadata:{workspace_internal_actor:true},
      })
      if (createError || !created.user) return json({error:'無法建立團隊身分'},400)
      const actor=created.user.id
      const {data:result,error:provisionError}=await admin.rpc('workspace_provision_actor',{
        p_source:user.id,p_actor:actor,p_email:email,
        p_invite:action.action==='join'?action.code:null,
        p_name:action.action==='create'?action.name:null,
      })
      if (provisionError || !isWorkspaceTarget(result) || result.actor_id!==actor) {
        // An ambiguous transport failure is not replayed. Only remove the new
        // Auth user when a structured SQL rejection proves the transaction failed.
        if (provisionError && /^[0-9A-Z]{5}$/.test(provisionError.code??'')) {
          await admin.auth.admin.deleteUser(actor).catch(()=>undefined)
        }
        const code=provisionError?.code
        return json({error:code==='23505'?'每個帳號最多擁有一個團隊、加入一個其他團隊':
          code==='42501'?'邀請已失效或無權加入':'團隊操作尚未確認，請重新讀取團隊清單'},400)
      }
      return json({organization_id:result.organization_id})
    }
    const {data:target,error:targetError}=await admin.rpc('workspace_switch_target',{
      p_source:user.id,p_organization_id:action.organizationId,
    })
    if (targetError || !isWorkspaceTarget(target)) return denied()
    // The target email is obtained from verified Auth metadata, never trusted
    // from a caller or editable profile. No email is sent by generateLink.
    const {data:{user:targetUser},error:targetUserError}=await admin.auth.admin.getUserById(target.actor_id)
    if (targetUserError || !targetUser?.email || targetUser.id!==target.actor_id) return denied()
    const {data:link,error:linkError}=await admin.auth.admin.generateLink({type:'magiclink',email:targetUser.email})
    if (linkError || link.user?.id!==target.actor_id || !link.properties?.hashed_token) return denied()
    return json({...target,token_hash:link.properties.hashed_token})
  } catch {
    // Never log credentials, invite codes, or one-time tokens.
    return json({error:'團隊服務暫時無法使用'},503)
  }
})
