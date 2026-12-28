import { supabase, createWorkspaceClient, createWorkspaceReader, WORKSPACE_SESSION_KEY } from './supabase'
import { runOnlineOperation } from './onlineOperation'
import { stopPhoneNotificationsOnLogout } from './phoneNotifications'
import { isCanonicalWorkspaceCandidate, isPreviewReadOnly, canonicalWorkspaceEndpoint } from './supabaseConfig'
import { browserSessionId, REQUEST_WORKSPACE_KEY } from './requestWorkspace'
import { adoptCandidateWorkspace, readCandidateWorkspace } from './candidateWorkspaceSession'

export type WorkspaceReauth = {password:string;totp?:{factorId:string;code:string}}
export type WorkspaceClosureStatus = {requestId:string;organizationId:string;requestedAt:string;scheduledFor:string;canCancel:boolean}

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
async function requestWorkspace(body:Record<string,unknown>) {
  if (!supabase || isPreviewReadOnly() || isCanonicalWorkspaceCandidate()) throw new Error('正式團隊服務尚未開放')
  const {data,error}=await supabase.functions.invoke('workspace-session',{body})
  if (error) {
    const response=(error as {context?:Response}).context
    const details=await response?.json().catch(()=>null)
    throw new Error(typeof details?.error==='string'?details.error:'團隊操作尚未確認，請重新讀取')
  }
  if (!data || typeof data!=='object' || data.error) throw new Error(data?.error || '無法確認團隊操作')
  return data
}
export async function createWorkspaceInvite(role:'admin'|'member') {
  if (!supabase || isPreviewReadOnly()) throw new Error('正式團隊服務尚未開放')
  return runOnlineOperation(async check=>{
    const {data,error}=await supabase!.rpc('workspace_create_invite',{p_role:role})
    check()
    if(error || !uuid.test(data?.code??'') || typeof data?.expires_at!=='string') throw new Error(error?.message || '無法建立邀請碼')
    return {code:String(data.code),expiresAt:String(data.expires_at)}
  })
}
export async function provisionWorkspace(action:'create'|'join',value:string):Promise<string> {
  return runOnlineOperation(async check=>{
    let data
    if (isCanonicalWorkspaceCandidate()) {
      if (!supabase || isPreviewReadOnly()) throw new Error('正式團隊服務尚未開放')
      const input=value.trim()
      if (action==='join' && !uuid.test(input)) throw new Error('請輸入有效邀請碼')
      if (action==='create' && (input.length<2 || input.length>50)) throw new Error('團隊名稱須為 2 至 50 字')
      const result=await supabase.rpc('candidate_provision_my_workspace',{
        p_invite:action==='join'?input:null,p_name:action==='create'?input:null,
      })
      check()
      if (result.error) throw new Error(result.error.code==='23505'?'已達團隊上限或已加入此團隊':'無法確認團隊操作，請重新讀取')
      data=result.data
    } else {
      data=await requestWorkspace(action==='create'?{action,name:value}:{action,code:value})
      check()
    }
    if (!uuid.test(data?.organization_id??'')) throw new Error('無法確認團隊資訊，請重新讀取')
    return data.organization_id
  })
}

/** Leave only the exact joined membership. The server revokes sole-team access. */
export async function leaveJoinedWorkspace(membershipId:string,organizationId:string):Promise<void> {
  if(!supabase||isPreviewReadOnly()||!isCanonicalWorkspaceCandidate()||!uuid.test(membershipId)||!uuid.test(organizationId))
    throw new Error('無法確認退出團隊資訊')
  await runOnlineOperation(async check=>{
    const {data,error}=await supabase!.rpc('candidate_leave_joined_workspace',{p_membership:membershipId})
    check()
    if(error?.code==='55000')throw new Error('該團隊仍有未下班、未完成 LINE 操作或照片處理，請先完成或請團隊老闆協助。')
    if(error||data!==organizationId)throw new Error('無法確認退出結果，請重新讀取團隊清單。')
  })
}

/** After confirmed last-team departure, discard the entire tab scope. */
export async function endDepartedWorkspaceSession():Promise<void> {
  if(!supabase||!isCanonicalWorkspaceCandidate())throw new Error('無法確認團隊身分')
  try {await stopPhoneNotificationsOnLogout()}catch{/* disabled server scope remains authoritative */}
  try {await supabase.auth.stopAutoRefresh()}catch{/* scope is already revoked */}
  try {await supabase.auth.signOut({scope:'local'})}catch{/* discard local credentials regardless */}
  try {
    const key=sessionStorage.getItem(WORKSPACE_SESSION_KEY)
    if(key&&/^eg-workspace-[0-9a-f-]{36}$/.test(key))sessionStorage.removeItem(key)
    sessionStorage.removeItem(WORKSPACE_SESSION_KEY)
  } finally {window.location.replace('/login')}
}


function parseClosureStatus(value:unknown,expectedOrganizationId:string):WorkspaceClosureStatus {
  const row=value as Record<string,unknown>|null
  const requestId=String(row?.request_id??''),organizationId=String(row?.organization_id??'')
  const requestedAt=String(row?.requested_at??''),scheduledFor=String(row?.scheduled_for??'')
  if(!uuid.test(requestId)||organizationId!==expectedOrganizationId.toLowerCase()||!Number.isFinite(Date.parse(requestedAt))||!Number.isFinite(Date.parse(scheduledFor)))
    throw new Error('無法確認解散申請狀態')
  return {requestId,organizationId,requestedAt,scheduledFor,canCancel:row?.can_cancel===true}
}
export async function getWorkspaceClosureStatus(organizationId:string):Promise<WorkspaceClosureStatus|null> {
  if(!supabase||isPreviewReadOnly()||!isCanonicalWorkspaceCandidate()||!uuid.test(organizationId))throw new Error('無法確認團隊資訊')
  return runOnlineOperation(async check=>{const {data,error}=await supabase!.rpc('candidate_workspace_closure_status',{p_organization:organizationId});check();if(error)throw new Error('無法讀取解散申請');return data==null?null:parseClosureStatus(data,organizationId)})
}
export async function requestWorkspaceClosure(organizationId:string):Promise<WorkspaceClosureStatus> {
  if(!supabase||isPreviewReadOnly()||!isCanonicalWorkspaceCandidate()||!uuid.test(organizationId))throw new Error('無法確認團隊資訊')
  return runOnlineOperation(async check=>{const {data,error}=await supabase!.rpc('candidate_request_workspace_closure',{p_organization:organizationId});check();if(error?.code==='55000')throw new Error('請先完成團隊資料與附件清冊匯出，並確認所有打卡、LINE 操作及照片寫入均已完成。');if(error)throw new Error('無法建立解散申請');return parseClosureStatus(data,organizationId)})
}
export async function cancelWorkspaceClosure(requestId:string):Promise<void> {
  if(!supabase||isPreviewReadOnly()||!isCanonicalWorkspaceCandidate()||!uuid.test(requestId))throw new Error('無法確認解散申請')
  await runOnlineOperation(async check=>{const {data,error}=await supabase!.rpc('candidate_cancel_workspace_closure',{p_request:requestId});check();if(error?.code==='55000')throw new Error('團隊解散已開始處理，無法取消。');if(error||data!==true)throw new Error('無法取消解散申請')})
}

/** Execute switch using a fresh tab-local session and full document reload.
 * No query cache, previous actor token or pending UI mutation is re-scoped.
 */
export async function switchFormalWorkspace(organizationId:string|null,reauth?:WorkspaceReauth,destination:'/'|'/login'='/'):Promise<void> {
  if (isCanonicalWorkspaceCandidate() && !reauth) {
    if (!supabase || !organizationId || !uuid.test(organizationId)) throw new Error('無法確認團隊')
    const source = supabase
    await runOnlineOperation(async check => {
      const { data: { session }, error } = await source.auth.getSession()
      const sessionId = session && browserSessionId(session.access_token)
      if (error || !session || !sessionId) throw new Error('登入已失效，請重新登入')
      check()
      const workspace = { sessionId, organizationId }
      const reader = createWorkspaceReader(session.access_token, workspace)
      const scope = await readCandidateWorkspace(reader)
      check()
      if (scope?.organizationId !== organizationId || scope.accountId !== session.user.id) {
        throw new Error('無法確認此團隊的存取權限')
      }
      await stopPhoneNotificationsOnLogout()
      check()
      sessionStorage.setItem(REQUEST_WORKSPACE_KEY, JSON.stringify(workspace))
      window.location.replace(destination)
    })
    return
  }
  if (isCanonicalWorkspaceCandidate()) {
    if(!supabase || !reauth?.password) throw new Error('請重新驗證密碼')
    const source=supabase
    const key='eg-workspace-'+crypto.randomUUID()
    const previousKey=sessionStorage.getItem(WORKSPACE_SESSION_KEY)
    await runOnlineOperation(async check=>{
      await adoptCandidateWorkspace({
        source,organizationId,reauth,assertConnected:check,
        async request(token,body){
          const endpoint=canonicalWorkspaceEndpoint()
          const response=await fetch(endpoint.url,{method:'POST',headers:{...endpoint.headers,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',redirect:'error'})
          if(!response.ok)throw new Error('團隊切換驗證失敗')
          return response.json()
        },
        createNext:()=>createWorkspaceClient(key),
        beforeCommit:stopPhoneNotificationsOnLogout,
        commit(){sessionStorage.setItem(WORKSPACE_SESSION_KEY,key)},
        discard(){sessionStorage.removeItem(key)},
      })
      // Don't revoke an old session another tab may still be using.
      // Remove only this tab's previous credentials after the new key commits.
      try {await source.auth.stopAutoRefresh()}catch{/* committed */ }
      try {if(previousKey&&previousKey!==key)sessionStorage.removeItem(previousKey)}catch{/* committed */}
      window.location.replace(destination)
    })
    return
  }
  if (!supabase || (organizationId!==null && !uuid.test(organizationId))) throw new Error('無法確認團隊')
  await runOnlineOperation(async check=>{
    const source=supabase!
    const data=await requestWorkspace({action:'switch',organizationId})
    check()
    if (!uuid.test(data.actor_id??'') || !uuid.test(data.organization_id??'') ||
      (organizationId!==null && data.organization_id!==organizationId) || typeof data.token_hash!=='string' || !data.token_hash) throw new Error('團隊身分資料異常')
    const key='eg-workspace-'+crypto.randomUUID()
    const next=createWorkspaceClient(key)
    let committed=false
    try {
      const {data:otp,error}=await next.auth.verifyOtp({type:'magiclink',token_hash:data.token_hash})
      check()
      if(error || !otp.session || otp.user?.id!==data.actor_id) throw new Error('團隊登入驗證失敗')
      const {data:profile,error:profileError}=await next.from('profiles').select('id,organization_id,account_status').eq('id',data.actor_id).single()
      check()
      if(profileError || profile?.id!==data.actor_id || profile.organization_id!==data.organization_id || profile.account_status!=='active') throw new Error('團隊身分已停用或無法確認')
      // Browser push subscriptions belong to one actor. Clear the old device
      // subscription rather than carrying its notifications into the new team.
      await stopPhoneNotificationsOnLogout()
      check()
      sessionStorage.setItem(WORKSPACE_SESSION_KEY,key)
      committed=true
      // Revoke only the previous session, not unrelated devices. Regardless
      // of transport failure, the prior actor will never be reused by this tab.
      await source.auth.signOut({scope:'local'}).catch(()=>undefined)
      window.location.replace('/')
    } finally {
      if(!committed) {
        await next.auth.signOut({scope:'local'}).catch(()=>undefined)
        sessionStorage.removeItem(key)
      }
      next.auth.stopAutoRefresh()
    }
  })
}
