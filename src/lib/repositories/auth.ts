import { accountToAuthEmail } from '@/domain/loginIdentity'
import type { AppUser } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { sb } from './client'
import { isCanonicalWorkspaceCandidate } from '@/lib/supabaseConfig'
import { verifyCandidateLoginMfa, type CandidateMfaInput } from '@/lib/candidateMfa'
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
    if (candidate && !scope) return null
    if (scope && scope.accountId !== auth.user.id) throw new AppError('登入與團隊身分不符')
    const { data, error } = await selectProfileRow(scope?.profileId ?? auth.user.id, candidate)
    if (error) throw new AppError(toUserMessage(error, '無法讀取個人資料'))
    if (!data || data.account_status === 'disabled') return null
    if (scope && (data.id !== scope.profileId || data.organization_id !== scope.organizationId || data.account_status !== 'active' || !('must_change_password' in data) || data.must_change_password !== false)) throw new AppError('團隊資料與驗證身分不符')
    return mapUser({ ...data, email: data.email ?? auth.user.email ?? null })
  },

  async signIn(account: string, password: string, mfa?: CandidateMfaInput): Promise<AppUser> {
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
        await verifyCandidateLoginMfa(client.auth, data.user.id, mfa)
        const current = await this.getCurrentUser()
        if (!current) throw new AppError('尚未確認有效團隊身分')
        return current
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

  async changeOwnPassword(newPassword: string): Promise<AppUser> {
    if (isCanonicalWorkspaceCandidate()) throw new AppError('候選模式尚未驗證改密流程')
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
