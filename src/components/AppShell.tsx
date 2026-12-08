import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { clearPostLoginRedirect } from '@/components/RequireAuth'
import { PRODUCT } from '@/domain/rules'
import { isBossLike, roleLevelNameOf } from '@/domain/roleGroups'
import { primaryNavigation } from '@/domain/navigation'
import { useNotices } from '@/hooks/useNotices'
import { useUser } from '@/hooks/useUser'

export function AppShell() {
  const navigate = useNavigate()
  const { user, logout, isLoggingOut } = useUser()
  const { unreadCount } = useNotices(user?.id)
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


      <Outlet />

      {user ? (
        <nav className="bottom-nav" aria-label="主要導覽" style={{ gridTemplateColumns: `repeat(${primaryNavigation(user).length}, minmax(0, 1fr))` }}>
          {primaryNavigation(user).map(item => (
            <NavLink key={item.path} to={item.path} end={item.path === '/'}>{item.label}</NavLink>
          ))}
        </nav>
      ) : null}
    </div>
  )
}
