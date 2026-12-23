import { workspaceRouteAllowed } from '@/domain/workspaceRouteAccess'
import { WorkIcon } from '@/components/WorkIcon'
import { useState, type FormEvent } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import {
  clearPostLoginRedirect,
  peekPostLoginRedirect,
} from '@/components/RequireAuth'
import { PRODUCT } from '@/domain/rules'
import { useUser } from '@/hooks/useUser'
import { isCanonicalWorkspaceCandidate } from '@/lib/supabaseConfig'
import { CandidateMfaRequired, type CandidateFactor } from '@/lib/candidateMfa'
import { isSupabaseConfigured } from '@/lib/supabase'

export function LoginPage() {
  const {
    user,
    loginWithPassword,
    isLoggingIn,
    isLoading, isError, refetch,
    passwordLoginError,
  } = useUser()

  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const [rejoinCode,setRejoinCode]=useState('')
  const candidate = isCanonicalWorkspaceCandidate()
  const [factors, setFactors] = useState<CandidateFactor[]>([])
  const [factorId, setFactorId] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const location = useLocation()
  const fromState =
    typeof (location.state as { from?: unknown } | null)?.from === 'string'
      ? String((location.state as { from: string }).from)
      : null

  if (!isLoading && !isError && user) {
    if (user.mustChangePassword) {
      return <Navigate to="/change-password" replace />
    }
    const pendingLineBind =
      typeof sessionStorage !== 'undefined' &&
      Boolean(sessionStorage.getItem('line_bind_pending_user_id'))
    const requested = fromState || peekPostLoginRedirect() || '/'
    const redirectTo = workspaceRouteAllowed(user, requested) ? requested : '/'
    clearPostLoginRedirect()
    return (
      <Navigate
        to={pendingLineBind ? '/line-bind-callback' : redirectTo || '/'}
        replace
      />
    )
  }

  if (isError) return <section className="panel stack auth-state-panel" role="alert"><h1>暫時無法確認登入狀態</h1><p>請重新讀取，確認連線後再登入。</p><button className="btn btn-primary" type="button" onClick={()=>void refetch()}>重新讀取</button></section>

  async function onPasswordLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)
    const codeField = event.currentTarget.elements.namedItem('totp') as HTMLInputElement | null
    const code = codeField?.value || undefined
    if (codeField) codeField.value = ''
    if (candidate) setPassword('')
    try {
      await loginWithPassword({ account, password, ...(candidate&&rejoinCode.trim()?{rejoinCode:rejoinCode.trim()}:{}), ...(candidate && code ? { mfa: { code, factorId: factorId || undefined } } : {}) })
    } catch (error) {
      if (candidate && error instanceof CandidateMfaRequired) {
        setFactors(error.factors)
        setFactorId(error.factors[0]?.id ?? '')
      } else if (candidate) {
        setFactors([])
        setFactorId('')
      }
    }
  }

  return (
    <div className="login-page">
      <div className="login-card stack fade-up">
        <section className="workspace-login-hero">
          <img src="/app-icon-v2-192.png" width="72" height="72" alt="" />
          <h1>{PRODUCT.name}</h1>
          <p>{PRODUCT.tagline}</p>
        </section>

        <section className="panel stack workspace-login-form">
          <strong>帳號／密碼登入</strong>
          <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>請使用管理者開通的帳號登入。</p>
          {isSupabaseConfigured ? (
            <form className="stack" onSubmit={(e) => void onPasswordLogin(e)}>
              <div className="field">
                <label htmlFor="login-account"><WorkIcon name="person" /> 帳號</label>
                <input
                  id="login-account"
                  type="text"
                  placeholder="請輸入帳號"
                  autoComplete="username"
                  disabled={candidate && isLoggingIn}
                  value={account}
                  onChange={(e) => { setAccount(e.target.value); setFactors([]); setFactorId(''); setRejoinCode('') }}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="login-password"><WorkIcon name="shield" /> 密碼</label>
                <input
                  id="login-password"
                  type="password"
                  placeholder="請輸入密碼"
                  autoComplete="current-password"
                  disabled={candidate && isLoggingIn}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              {candidate && <details open={rejoinCode?true:undefined}>
                <summary>已退出團隊，持新邀請碼重新加入</summary>
                <div className="field">
                  <label htmlFor="login-rejoin">一次性團隊邀請碼</label>
                  <input id="login-rejoin" value={rejoinCode} onChange={e=>setRejoinCode(e.target.value)} disabled={isLoggingIn} maxLength={64} autoComplete="off"/>
                  <small className="muted">使用原帳號及密碼。若加入已成功但切換中斷，清空邀請碼後重新登入。</small>
                </div>
              </details>}
              {candidate && factors.length > 0 && <div className="field">
                <label htmlFor="login-factor">驗證器</label>
                <select id="login-factor" value={factorId} onChange={e=>setFactorId(e.target.value)} disabled={isLoggingIn}>
                  {factors.map(f=><option key={f.id} value={f.id}>{f.label}</option>)}
                </select>
                <label htmlFor="login-totp">雙重驗證碼</label>
                <input id="login-totp" name="totp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={isLoggingIn}/>
              </div>}
              {formError ? (
                <p style={{ color: 'var(--danger)', margin: 0 }}>{formError}</p>
              ) : null}
              {passwordLoginError ? (
                <p style={{ color: 'var(--danger)', margin: 0 }}>
                  {passwordLoginError.message}
                </p>
              ) : null}
              <button className="btn btn-steel btn-block" type="submit" disabled={isLoggingIn}>
                {isLoggingIn ? '登入中…' : '登入'}
              </button>
            </form>
          ) : (
            <p role="alert">系統連線設定異常，請聯絡管理者。</p>
          )}
        </section>
        <nav className="row" aria-label="法律文件" style={{ justifyContent: 'center', fontSize: '0.82rem' }}>
          <a href="/privacy.html">隱私政策草案</a>
          <span aria-hidden="true">·</span>
          <a href="/terms.html">服務條款草案</a>
        </nav>
      </div>
    </div>
  )
}
