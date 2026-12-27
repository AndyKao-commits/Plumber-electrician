import './loginPage.css'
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
  const [showPassword, setShowPassword] = useState(false)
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
    const codeField = event.currentTarget.elements.namedItem('totp') as HTMLInputElement | null
    const code = codeField?.value || undefined
    if (codeField) codeField.value = ''
    setShowPassword(false)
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
    <main className="auth-login">
      <div className="auth-login-layout">
        <header className="auth-login-brand">
          <div className="auth-login-brand-lockup">
            <img src="/app-icon-v2-192.png" width="48" height="48" alt="" />
            <div><h1>{PRODUCT.name}</h1><p>{PRODUCT.tagline}</p></div>
          </div>
        </header>

        <section className="auth-login-panel" aria-labelledby="login-heading">
          <div className="auth-login-heading">
            <h2 id="login-heading">登入</h2>
            <p>請使用管理者開通的帳號。</p>
          </div>
          {isSupabaseConfigured ? (
            <form className="auth-login-fields" onSubmit={(e) => void onPasswordLogin(e)}>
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
                <div className="auth-login-password">
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="請輸入密碼"
                    autoComplete="current-password"
                    disabled={candidate && isLoggingIn}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <button type="button" aria-controls="login-password" aria-label={showPassword ? '隱藏密碼' : '顯示密碼'} onClick={() => setShowPassword(value => !value)}>{showPassword ? '隱藏' : '顯示'}</button>
                </div>
              </div>
              {candidate && factors.length > 0 && <div className="field">
                <label htmlFor="login-factor">驗證器</label>
                <select id="login-factor" value={factorId} onChange={e=>setFactorId(e.target.value)} disabled={isLoggingIn}>
                  {factors.map(f=><option key={f.id} value={f.id}>{f.label}</option>)}
                </select>
                <label htmlFor="login-totp">雙重驗證碼</label>
                <input id="login-totp" name="totp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={isLoggingIn}/>
              </div>}
              {passwordLoginError ? (
                <p className="auth-login-error" role="alert">
                  {passwordLoginError.message}
                </p>
              ) : null}
              <button className="btn auth-login-submit" type="submit" disabled={isLoggingIn}>
                {isLoggingIn ? '登入中…' : '登入'}
              </button>
              {candidate && <details className="auth-login-rejoin" open={rejoinCode?true:undefined}>
                <summary>持邀請碼加入團隊</summary>
                <div className="field">
                  <label htmlFor="login-rejoin">一次性團隊邀請碼</label>
                  <input id="login-rejoin" value={rejoinCode} onChange={e=>setRejoinCode(e.target.value)} disabled={isLoggingIn} maxLength={64} autoComplete="off"/>
                  <small className="muted">目前沒有團隊時，可用原帳號、密碼和邀請碼加入。已登入的成員可從「更多 → 輸入邀請碼」加入。</small>
                </div>
              </details>}
            </form>
          ) : (
            <p role="alert">系統連線設定異常，請聯絡管理者。</p>
          )}
          <nav className="auth-login-legal" aria-label="法律文件">
            <a href="/privacy.html">隱私政策草案</a>
            <a href="/terms.html">服務條款草案</a>
          </nav>
        </section>
      </div>
    </main>
  )
}
