import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { clearPostLoginRedirect } from '@/components/RequireAuth'
import { PRODUCT } from '@/domain/rules'
import { isBossLike, roleLevelNameOf } from '@/domain/roleGroups'
import { useNotices } from '@/hooks/useNotices'
import { useEffect, useState } from 'react'
import { useUser } from '@/hooks/useUser'

export function AppShell() {
  const navigate = useNavigate()
  const { user, logout, isLoggingOut } = useUser()
  const { unreadCount } = useNotices(user?.id)
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const refresh = () => setOnline(navigator.onLine)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', refresh)
    refresh()
    return () => {
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', refresh)
    }
  }, [])
  const uiTone = isBossLike(user) ? 'admin' : 'staff'

  async function onLogout() {
    clearPostLoginRedirect()
    try {
      await logout()
    } finally {
      clearPostLoginRedirect()
      navigate('/login', { replace: true })
    }
  }

  return (
    <div className="app-shell" data-ui-tone={uiTone}>
      <header className="topbar">
        <div className="brand">
          <strong>{PRODUCT.name}</strong>
          {user ? (
            <span>
              {user.name} · {roleLevelNameOf(user)}
            </span>
          ) : null}
        </div>
        {user ? (
          <div className="row">
            <NavLink to="/notifications" className="btn btn-ghost">
              通知{unreadCount > 0 ? ` ${unreadCount}` : ''}
            </NavLink>
            <button
              className="btn btn-ghost"
              type="button"
              disabled={isLoggingOut}
              onClick={() => void onLogout()}
            >
              {isLoggingOut ? '登出中…' : '登出'}
            </button>
          </div>
        ) : null}
      </header>

      {!online ? (
        <div className="panel" role="alert" style={{ marginBottom: 16, padding: 16 }}>
          <strong>目前網路未連線</strong>
          <p className="muted" style={{ margin: '4px 0 0' }}>請重新連線後再操作，系統不支援離線寫入。</p>
        </div>
      ) : null}

      <Outlet />

      {user ? (
        <nav className="bottom-nav" aria-label="主要導覽">
          <NavLink to="/" end>
            首頁
          </NavLink>
          <NavLink to="/sites">工地</NavLink>
          <NavLink to="/expenses">收支</NavLink>
          <NavLink to="/attendance">出勤</NavLink>
          <NavLink to="/more">更多</NavLink>
        </nav>
      ) : null}
    </div>
  )
}
