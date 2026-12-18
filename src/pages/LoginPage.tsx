import { workspaceRouteAllowed } from '@/domain/workspaceRouteAccess'
import { WorkIcon } from '@/components/WorkIcon'
import { useState, type FormEvent } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import {
  clearPostLoginRedirect,
  peekPostLoginRedirect,
} from '@/components/RequireAuth'
import { PRODUCT } from '@/domain/rules'
import { isBossLike, roleLevelNameOf } from '@/domain/roleGroups'
import { useUser } from '@/hooks/useUser'
import { isSupabaseConfigured } from '@/lib/supabase'

export function LoginPage() {
  const {
    user,
    directory,
    loginAs,
    loginWithPassword,
    isLoggingIn,
    isLoading, isError, refetch,
    isDemoMode,
    passwordLoginError,
  } = useUser()

  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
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

  async function onPasswordLogin(event: FormEvent) {
    event.preventDefault()
    setFormError(null)
    try { await loginWithPassword({ account, password }) } catch { /* mutation error is displayed in the form */ }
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
          <strong>{isDemoMode ? '選擇身分開始' : '帳號／密碼登入'}</strong>
          {isDemoMode ? (
            <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
              本機示範（未連線正式資料庫）
            </p>
          ) : (
            <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
              請使用管理者開通的帳號登入。
            </p>
          )}

          {!isDemoMode && isSupabaseConfigured ? (
            <form className="stack" onSubmit={(e) => void onPasswordLogin(e)}>
              <div className="field">
                <label htmlFor="login-account"><WorkIcon name="person" /> 帳號</label>
                <input
                  id="login-account"
                  type="text"
                  placeholder="請輸入帳號"
                  autoComplete="username"
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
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
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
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
            <div className="stack">
              {directory.map((accountOption) => (
                <button
                  key={accountOption.id}
                  type="button"
                  className={`account-option${isBossLike(accountOption) ? ' is-admin' : ''}`}
                  disabled={isLoggingIn}
                  onClick={() => void loginAs(accountOption.id)}
                >
                  <div>
                    <strong>{accountOption.name}</strong>
                    <span>{accountOption.email || "示範帳號"}</span>
                  </div>
                  <span className="badge">
                    {roleLevelNameOf(accountOption)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
