import { accountToAuthEmail } from '@/domain/loginIdentity'
import type { AppUser } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { sb } from './client'
import { isCanonicalWorkspaceCandidate, canonicalWorkspaceEndpoint } from '@/lib/supabaseConfig'
import { verifyCandidateLoginMfa, type CandidateMfaInput } from '@/lib/candidateMfa'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { readCandidateWorkspace } from '@/lib/candidateWorkspaceSession'
import { selectProfileRow, mapUser } from './profileRows'
import type { RepositoryContext } from './context'

export const authRepos = {
  async getCurrentUser(): Promise<AppUser | null> {
    const client = sb()
    const { data: auth, error: authError } = await client.auth.getUser()
    if (authError) {
      // Expired or absent sessions require login; transport failures must not
      // masquerade as logout or allow cached account data to keep rendering.
      if (authError.name === 'AuthSessionMissingError' || authError.status === 401 || authError.status === 403) return null
      throw new AppError(toUserMessage(authError, '暫時無法確認登入狀態'))
    }
    if (!auth.user) return null

    const candidate = isCanonicalWorkspaceCandidate()
    const scope = candidate ? await readCandidateWorkspace(client) : null
    if (candidate && !scope) {
      const {data,error}=await client.rpc('candidate_initial_password_status')
      if(error)throw new AppError('無法確認首次登入狀態')
      if(!data)return null
      if(data.id!==auth.user.id||data.must_change_password!==true||
        typeof data.organization_id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.organization_id)||
        typeof data.name!=='string'||typeof data.created_at!=='string'||
        (data.role!=='boss'&&data.role!=='employee'))throw new AppError('首次登入身分不符')
      // Restricted setup only. No business profile, feature or permission data
      // is synthesized; RequireAuth redirects this user to ChangePasswordPage.
      return mapUser({...data,email:auth.user.email??null,finance_authorized:false,pay_type:null,line_user_id:null})
    }
    if (scope && scope.accountId !== auth.user.id) throw new AppError('登入與團隊身分不符')
    const { data, error } = await selectProfileRow(scope?.profileId ?? auth.user.id, candidate)
    if (error) throw new AppError(toUserMessage(error, '無法讀取個人資料'))
    if (!data || data.account_status === 'disabled') return null
    if (scope && (data.id !== scope.profileId || data.organization_id !== scope.organizationId || data.account_status !== 'active' || !('must_change_password' in data) || data.must_change_password !== false)) throw new AppError('團隊資料與驗證身分不符')
    return mapUser({ ...data, email: data.email ?? auth.user.email ?? null })
  },

  async signIn(account: string, password: string, mfa?: CandidateMfaInput, rejoinCode?: string): Promise<AppUser> {
    const client = sb()
    let authEmail: string
    try {
      authEmail = accountToAuthEmail(account).authEmail
    } catch (e) {
      throw new AppError(e instanceof Error ? e.message : '帳號格式無效')
    }
    const { data, error } = await client.auth.signInWithPassword({
      email: authEmail,
      password,
    })
    if (error) throw new AppError(toUserMessage(error, '登入失敗'))
    if (!data.user) throw new AppError('登入失敗')

    if (isCanonicalWorkspaceCandidate()) {
      try {
        const factorId = await verifyCandidateLoginMfa(client.auth, data.user.id, mfa)
        const current = await this.getCurrentUser()
        if (current) {
          if (rejoinCode) throw new AppError('已有團隊身分，請使用一般登入')
          return current
        }
        // Only an explicit password login may discover a remaining membership.
        // A refresh of a revoked/bound session must never change its team.
        let target: unknown, targetError: unknown
        if (rejoinCode) {
          if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rejoinCode))
            throw new AppError('請輸入有效邀請碼')
          const joined = await runOnlineOperation(async check=>{
            const result=await client.rpc('candidate_rejoin_departed_workspace',{p_invite:rejoinCode})
            check()
            if(result.error)throw new AppError('無法確認重新加入，請確認邀請碼或改用一般登入')
            return result.data
          })
          if(typeof joined?.profile_id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(joined.profile_id))throw new AppError('無法確認重新加入，請改用一般登入')
          target=joined?.organization_id
        } else {
          const result=await client.rpc('candidate_login_fallback_target')
          target=result.data;targetError=result.error
        }
        if(targetError||typeof target!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target))
          throw new AppError('尚未確認有效團隊身分')
        const {switchFormalWorkspace}=await import('@/lib/workspaceSession')
        await switchFormalWorkspace(target,{password,...(factorId&&mfa?.code?{totp:{factorId,code:mfa.code}}:{})},'/login')
        // The verified handoff replaces the document; no source profile renders.
        return await new Promise<AppUser>(()=>{})
      } catch (e) {
        await client.auth.signOut({scope:'local'})
        throw e
      }
    }

    const { data: profile, error: profileError } = await selectProfileRow(
      data.user.id,
    )
    if (profileError) throw new AppError(toUserMessage(profileError, '無法讀取個人資料'))
    if (!profile || profile.account_status === 'disabled') {
      // A disabled original-team role must not disable another active team.
      // The trusted resolver can only select a verified active membership.
      try {
        const { switchFormalWorkspace }=await import('@/lib/workspaceSession')
        await switchFormalWorkspace(null)
        // A successful switch replaces this document and its entire query cache.
        return await new Promise<AppUser>(()=>{})
      } catch {
        await client.auth.signOut({scope:'local'})
        throw new AppError('帳號未啟用或無法存取，請聯絡管理員')
      }
    }
    return mapUser({ ...profile, email: profile.email ?? data.user.email ?? null })
  },

  /** Legacy caller compatibility: public account registration is disabled. */
  async signUp(input: {
    name: string
    account: string
    password: string
    organizationName?: string | null
  }): Promise<AppUser> {
    void input
    throw new AppError('本系統不開放自行註冊，請由管理員開通帳號')
  },

  async signOut(): Promise<void> {
    const { error } = isCanonicalWorkspaceCandidate() ? await sb().auth.signOut({scope:'local'}) : await sb().auth.signOut()
    // Already signed out / missing session is fine.
    if (error && !/session|not authenticated|jwt/i.test(error.message)) {
      throw new AppError(toUserMessage(error, '登出失敗'))
    }
  },

  async changeOwnPassword(newPassword: string, currentPassword?: string): Promise<AppUser | null> {
    if (isCanonicalWorkspaceCandidate()) {
      if(!currentPassword||newPassword.length<6||newPassword===currentPassword||
        new TextEncoder().encode(newPassword).byteLength>72)throw new AppError('請設定不同的新密碼（至少 6 碼，最多 72 位元組）')
      return runOnlineOperation(async check=>{
        const client=sb()
        const {data,error}=await client.auth.getSession()
        check()
        if(error||!data.session)throw new AppError('尚未登入')
        const endpoint=canonicalWorkspaceEndpoint()
        const response=await fetch(endpoint.url,{method:'POST',headers:{...endpoint.headers,Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},cache:'no-store',redirect:'error',
          body:JSON.stringify({action:'initial-password',currentPassword,newPassword})})
        const result=await response.json().catch(()=>null)
        check()
        if(response.status===403)throw new AppError('目前密碼或首次改密驗證失敗')
        if(!response.ok||result?.changed!==true)throw new AppError('改密結果尚未確認，請重新登入並確認目前密碼')
        // The server has revoked all sessions. A full reload removes the
        // pending profile and cached UI; do not adopt a new session here.
        await client.auth.signOut({scope:'local'})
        check()
        return null
      })
    }
    if (newPassword.length < 6) throw new AppError('新密碼至少 6 碼')
    const client = sb()
    const { error } = await client.auth.updateUser({ password: newPassword })
    if (error) throw new AppError(toUserMessage(error, '更改密碼失敗'))

    const { data, error: rpcError } = await client.rpc('mark_password_changed')
    if (rpcError) {
      throw new AppError(toUserMessage(rpcError, '密碼已更新，但無法清除改密標記'))
    }
    const row = Array.isArray(data) ? data[0] : data
    if (!row) {
      const current = await this.getCurrentUser()
      if (!current) throw new AppError('密碼已更新，請重新登入')
      return { ...current, mustChangePassword: false }
    }
    return mapUser({
      ...row,
      must_change_password: false,
    })
  },
} satisfies ThisType<Pick<RepositoryContext, 'getCurrentUser'>>
