// Candidate-only MFA orchestration. Supabase Auth and the scoped DB RPC
// independently enforce assurance; no client-supplied factor grants access.
import type { SupabaseClient } from '@supabase/supabase-js'

type Auth = SupabaseClient['auth']
export type CandidateFactor = { id: string; label: string }
export type CandidateMfaInput = { factorId?: string; code?: string }

export class CandidateMfaRequired extends Error {
  readonly factors: CandidateFactor[]
  constructor(factors: CandidateFactor[], message = '請輸入雙重驗證碼後重新登入') {
    super(message)
    this.name = 'CandidateMfaRequired'
    this.factors = factors
  }
}

export async function readCandidateMfa(auth: Auth) {
  const [levels, factors] = await Promise.all([
    auth.mfa.getAuthenticatorAssuranceLevel(),
    auth.mfa.listFactors(),
  ])
  if (levels.error || factors.error || !levels.data || !factors.data) throw Error('無法確認雙重驗證狀態')
  const { currentLevel, nextLevel } = levels.data
  if (currentLevel !== 'aal1' && currentLevel !== 'aal2') throw Error('無法確認登入驗證等級')
  const verified = factors.data.all.filter(f => f.status === 'verified')
  const choices = verified.filter(f => f.factor_type === 'totp').map((f, i) => ({
    id: f.id,
    label: f.friendly_name || '驗證器 ' + (i + 1),
  }))
  if (nextLevel !== (verified.length ? 'aal2' : 'aal1') || (verified.length && !choices.length))
    throw Error('目前無法確認支援的雙重驗證方式')
  if (currentLevel === 'aal2' && !choices.length) throw Error('登入驗證等級不符')
  return { currentLevel, choices }
}

export async function verifyCandidateLoginMfa(auth: Auth, accountId: string, input?: CandidateMfaInput) {
  const { currentLevel, choices } = await readCandidateMfa(auth)
  if (currentLevel !== 'aal1') throw Error('登入驗證等級不符')
  if (!choices.length) {
    if (input?.code || input?.factorId) throw Error('此帳號沒有可用的驗證器')
    return
  }
  const factor = choices.find(f => f.id === input?.factorId) ?? (!input?.factorId && choices.length === 1 ? choices[0] : undefined)
  if (!factor || !/^\d{6}$/.test(input?.code ?? '')) throw new CandidateMfaRequired(choices)
  const verified = await auth.mfa.challengeAndVerify({ factorId: factor.id, code: input!.code! })
  if (verified.error || !verified.data?.access_token) throw new CandidateMfaRequired(choices, '雙重驗證失敗，請重新輸入驗證碼')
  const [user, level] = await Promise.all([
    auth.getUser(verified.data.access_token),
    auth.mfa.getAuthenticatorAssuranceLevel(verified.data.access_token),
  ])
  if (user.error || user.data.user?.id !== accountId || level.error || level.data?.currentLevel !== 'aal2')
    throw Error('雙重驗證身分不符')
  return factor.id
}
