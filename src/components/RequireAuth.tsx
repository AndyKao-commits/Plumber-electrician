import { workspaceRouteAllowed } from '@/domain/workspaceRouteAccess'
import type { ReactNode } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { useUser } from '@/hooks/useUser'

const POST_LOGIN_REDIRECT_KEY = 'post_login_redirect'

export function rememberPostLoginRedirect(path: string) {
  if (!path || path === '/login') return
  try {
    sessionStorage.setItem(POST_LOGIN_REDIRECT_KEY, path)
  } catch {
    /* ignore */
  }
}

export function peekPostLoginRedirect(): string | null {
  try {
    const value = sessionStorage.getItem(POST_LOGIN_REDIRECT_KEY)
    return value && value !== '/login' ? value : null
  } catch {
    return null
  }
}

export function clearPostLoginRedirect() {
  try {
    sessionStorage.removeItem(POST_LOGIN_REDIRECT_KEY)
  } catch {
    /* ignore */
  }
}

export function RequireAuth({ children, checkRoute = true }: { children: ReactNode; checkRoute?: boolean }) {
  const { user, isLoading, isError, refetch } = useUser()
  const location = useLocation()

  if (isLoading) {
    return <div className="empty">載入中…</div>
  }

  if (isError) {
    return <section className="panel stack auth-state-panel" role="alert">
      <h1>暫時無法確認登入狀態</h1><p>請確認網路連線，再重新讀取。為保護資料，工作頁面已暫停。</p>
      <button className="btn btn-primary" type="button" onClick={()=>void refetch()}>重新讀取</button>
    </section>
  }

  if (!user || user.accountStatus === 'disabled') {
    const from = `${location.pathname}${location.search}`
    rememberPostLoginRedirect(from)
    return <Navigate to="/login" replace state={{ from }} />
  }

  if (
    user.mustChangePassword &&
    location.pathname !== '/change-password'
  ) {
    return <Navigate to="/change-password" replace />
  }

  if (checkRoute && !workspaceRouteAllowed(user, location.pathname)) {
    return <section className="panel stack auth-state-panel" role="alert">
      <h1>目前無法使用此功能</h1><p>你的團隊身分沒有此頁面的操作權限。</p>
      <Link className="btn btn-primary" to={location.pathname.startsWith('/liff/')?'/liff':'/'}>返回工作台</Link>
    </section>
  }
  return children
}
