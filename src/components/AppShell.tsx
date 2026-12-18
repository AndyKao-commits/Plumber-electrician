import { WorkIcon, workIconForPath } from '@/components/WorkIcon'
import { AnnouncementPopup } from '@/components/OrgAnnouncements'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { clearPostLoginRedirect } from '@/components/RequireAuth'
import { PRODUCT } from '@/domain/rules'
import { roleLevelNameOf } from '@/domain/roleGroups'
import { primaryNavigation } from '@/domain/navigation'
import { useNotices } from '@/hooks/useNotices'
import { useUser } from '@/hooks/useUser'
import { supabaseRepos } from '@/lib/supabaseRepos'

export function AppShell() {
  const navigate = useNavigate()
  const { user, logout, isLoggingOut } = useUser()
  const { unreadCount } = useNotices(user?.id)
  const organizationQuery = useQuery({
    queryKey: ['organization', user?.organizationId],
    enabled: Boolean(user),
    queryFn: () => supabaseRepos.getCurrentOrganization(),
  })
  const organizationName = organizationQuery.data?.name || PRODUCT.name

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
    <div className="app-shell">
      <header className="topbar workspace-topbar">
        <div className="workspace-identity">
          <div className="workspace-mark" aria-hidden="true">{Array.from(organizationName.trim()).slice(0, 2).join('')}</div>
          <div className="brand">
            <strong title={organizationName}>{organizationName}</strong>
            {user ? <span title={`${user.name} · ${roleLevelNameOf(user)}`}>{user.name} · {roleLevelNameOf(user)}</span> : null}
          </div>
        </div>
        {user ? (
          <div className="workspace-header-actions">
            <NavLink to="/notifications" className="workspace-header-action" aria-label={`通知中心（${unreadCount} 則未讀）`} title="通知中心">
              <WorkIcon name="bell" />
              {unreadCount > 0 ? <span className="workspace-unread" aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span> : null}
            </NavLink>
            <NavLink to="/profile" className="workspace-header-action" aria-label="個人中心" title="個人中心">
              <WorkIcon name="person" />
            </NavLink>
            <button
              className="workspace-header-action"
              aria-label={isLoggingOut ? '登出中…' : '登出'}
              title="登出"
              type="button"
              disabled={isLoggingOut}
              onClick={() => void onLogout()}
            >
              <WorkIcon name="logout" />
            </button>
          </div>
        ) : null}
      </header>

      <Outlet />
      <AnnouncementPopup />

      {user ? (
        <nav className="bottom-nav" aria-label="主要導覽" style={{ gridTemplateColumns: `repeat(${primaryNavigation(user).length}, minmax(0, 1fr))` }}>
          {primaryNavigation(user).map(item => (
            <NavLink key={item.path} to={item.path} end={item.path === '/'}><WorkIcon name={item.path === '/' && item.label === '打卡' ? 'clock' : workIconForPath(item.path)} /><span>{item.label}</span></NavLink>
          ))}
        </nav>
      ) : null}
    </div>
  )
}
