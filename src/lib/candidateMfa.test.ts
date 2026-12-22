import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CandidateMfaRequired, readCandidateMfa, verifyCandidateLoginMfa } from './candidateMfa'

const factor = { id: 'factor-1', friendly_name: 'Authenticator', status: 'verified', factor_type: 'totp' }
function fixture(all: unknown[] = [], nextLevel = 'aal1') {
  const level = vi.fn().mockResolvedValue({ data: { currentLevel: 'aal1', nextLevel }, error: null })
  const list = vi.fn().mockResolvedValue({ data: { all }, error: null })
  const challenge = vi.fn().mockResolvedValue({ data: { access_token: 'fresh' }, error: null })
  const getUser = vi.fn().mockResolvedValue({ data: { user: { id: 'account' } }, error: null })
  const auth = { getUser, mfa: { getAuthenticatorAssuranceLevel: level, listFactors: list, challengeAndVerify: challenge } } as unknown as SupabaseClient['auth']
  return { auth, level, list, challenge, getUser }
}

describe('candidate login MFA', () => {
  it('allows password-only solely when verified factors absent and AAL agrees', async () => {
    const f = fixture()
    await expect(verifyCandidateLoginMfa(f.auth, 'account')).resolves.toBeUndefined()
    expect(f.challenge).not.toHaveBeenCalled()
    f.level.mockResolvedValue({data:{currentLevel:'aal1',nextLevel:'aal2'},error:null})
    await expect(verifyCandidateLoginMfa(f.auth,'account')).rejects.toThrow()
  })
  it('requires a confirmed TOTP factor and a valid format; rejects provided unknown ID', async () => {
    const f = fixture([factor], 'aal2')
    await expect(verifyCandidateLoginMfa(f.auth,'account')).rejects.toBeInstanceOf(CandidateMfaRequired)
    await expect(verifyCandidateLoginMfa(f.auth,'account',{factorId:'foreign',code:'123456'})).rejects.toBeInstanceOf(CandidateMfaRequired)
    expect(f.challenge).not.toHaveBeenCalled()
  })
  it('never silently selects a factor when several are available', async () => {
    const f = fixture([factor,{...factor,id:'factor-2'}],'aal2')
    await expect(verifyCandidateLoginMfa(f.auth,'account',{code:'123456'})).rejects.toBeInstanceOf(CandidateMfaRequired)
    expect(f.challenge).not.toHaveBeenCalled()
  })
  it('rejects failed OTP and unsupported verified factor types', async () => {
    const f = fixture([factor],'aal2')
    f.challenge.mockResolvedValue({data:null,error:{message:'invalid'}})
    await expect(verifyCandidateLoginMfa(f.auth,'account',{code:'123456'})).rejects.toBeInstanceOf(CandidateMfaRequired)
    await expect(readCandidateMfa(fixture([{...factor,factor_type:'phone'}],'aal2').auth)).rejects.toThrow()
  })
  it('verifies exact returned token, same account and AAL2 before success', async () => {
    const f=fixture([factor],'aal2')
    f.level.mockResolvedValueOnce({data:{currentLevel:'aal1',nextLevel:'aal2'},error:null}).mockResolvedValueOnce({data:{currentLevel:'aal2',nextLevel:'aal2'},error:null})
    await expect(verifyCandidateLoginMfa(f.auth,'account',{code:'123456'})).resolves.toBeUndefined()
    expect(f.challenge).toHaveBeenCalledWith({factorId:factor.id,code:'123456'})
    expect(f.getUser).toHaveBeenCalledWith('fresh')
    expect(f.level).toHaveBeenLastCalledWith('fresh')
  })
  it('rejects wrong identity and failed factor lookup', async () => {
    const f=fixture([factor],'aal2')
    f.getUser.mockResolvedValue({data:{user:{id:'other'}},error:null})
    f.level.mockResolvedValueOnce({data:{currentLevel:'aal1',nextLevel:'aal2'},error:null}).mockResolvedValueOnce({data:{currentLevel:'aal2',nextLevel:'aal2'},error:null})
    await expect(verifyCandidateLoginMfa(f.auth,'account',{code:'123456'})).rejects.toThrow('雙重驗證身分不符')
    f.list.mockResolvedValue({data:null,error:{message:'offline'}})
    await expect(readCandidateMfa(f.auth)).rejects.toThrow()
  })
})
