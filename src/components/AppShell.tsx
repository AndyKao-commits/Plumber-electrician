import { switchFormalWorkspace } from '@/lib/workspaceSession'
import { useWorkspaceMemberships } from '@/hooks/useWorkspaceMemberships'
import { workspaceRouteAllowed } from '@/domain/workspaceRouteAccess'
import { workspaceMark } from '@/domain/workspaceIdentity'
import { useWorkspaceOrganization } from '@/hooks/useWorkspaceOrganization'
import { previewOrganizationName, previewTeamsEnabled, previewTeamOptions, switchPreviewTeam } from '@/lib/workspacePreviewTeams'
import { useRef, useState } from 'react'
import { isBossLike } from '@/domain/roleGroups'
import { WorkIcon, workIconForPath } from '@/components/WorkIcon'
import { AnnouncementPopup } from '@/components/OrgAnnouncements'
import { Link, NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom'
import { clearPostLoginRedirect } from '@/components/RequireAuth'
import { PRODUCT } from '@/domain/rules'
import { roleLevelNameOf } from '@/domain/roleGroups'
import { activePrimaryPath, primaryNavigation } from '@/domain/navigation'
import { useNotices } from '@/hooks/useNotices'
import { useUser } from '@/hooks/useUser'

export function AppShell() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const teamDialog = useRef<HTMLDialogElement>(null)
  const [teamSwitchError, setTeamSwitchError] = useState('')
  const [switching,setSwitching]=useState(false)
  const { user, logout, isLoggingOut, isFormalMode } = useUser()
  const { unreadCount, isLoading: noticesLoading, error: noticesError } = useNotices(user?.id)
  const organizationQuery = useWorkspaceOrganization(user, isFormalMode)
  const memberships = useWorkspaceMemberships(user, isFormalMode)
  const otherMemberships = memberships.isError ? [] : memberships.data?.filter(team=>team.id!==user?.organizationId) ?? []
  const organizationName = organizationQuery.data?.name || (isFormalMode ? PRODUCT.name : previewOrganizationName(user?.organizationId))

  const demoTeams = !isFormalMode && previewTeamsEnabled ? previewTeamOptions(user) : []
  const hasTeamSwitch = demoTeams.length > 1
  const selectTeam = async (id: string) => {
    if (!user || switching || id === user.organizationId) return
    if (!window.confirm('切換團隊將返回首頁，尚未儲存的操作不會保留。確定切換？')) return
    try { setSwitching(true); setTeamSwitchError(''); if(isFormalMode) await switchFormalWorkspace(id); else switchPreviewTeam(user, id) }
    catch (error) { setTeamSwitchError(error instanceof Error ? error.message : '無法切換團隊'); setSwitching(false) }
  }

  const navigation = primaryNavigation(user)
  const activePath = activePrimaryPath(user, pathname)

  async function onLogout() {
    clearPostLoginRedirect()
    try {
      await logout()
      teamDialog.current?.close()
      clearPostLoginRedirect()
      navigate('/login', { replace: true })
    } catch (err) {
      setTeamSwitchError(err instanceof Error ? err.message : '無法確認登出，請重新嘗試')
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar workspace-topbar">
        <button type="button" className="workspace-identity workspace-team-trigger" aria-label={hasTeamSwitch || otherMemberships.some(t=>t.switchable) ? "切換團隊" : "查看團隊"} aria-haspopup="dialog" onClick={()=>{setTeamSwitchError('');teamDialog.current?.showModal()}}>
          <div className="workspace-mark" aria-hidden="true">{workspaceMark(organizationName)}</div>
          <div className="brand">
            <strong title={organizationName}><span className="workspace-team-name">{organizationName}</span> <span className="workspace-team-chevron"><WorkIcon name="down" /></span></strong>
            {user ? <span title={`${user.name} · ${roleLevelNameOf(user)}`}>{user.name} · {roleLevelNameOf(user)}</span> : null}
          </div>
        </button>
        {user ? (
          <div className="workspace-header-actions">
            <NavLink to="/notifications" className="workspace-header-action" aria-label={noticesLoading || noticesError ? "通知中心" : `通知中心（${unreadCount} 則未讀）`} title="通知中心">
              <WorkIcon name="bell" />
              {!noticesLoading && !noticesError && unreadCount > 0 ? <span className="workspace-unread" aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span> : null}
            </NavLink>
            <NavLink to="/profile" className="workspace-header-action" aria-label="個人中心" title="個人中心">
              <WorkIcon name="person" />
            </NavLink>

          </div>
        ) : null}
      </header>

      <dialog ref={teamDialog} className="workspace-team-sheet" aria-labelledby="workspace-team-sheet-title" onClick={e=>{if(e.target===e.currentTarget) teamDialog.current?.close()}}>
        <div className="stack"><span className="mock-sheet-handle" aria-hidden="true"/><h2 id="workspace-team-sheet-title">{hasTeamSwitch || otherMemberships.some(t=>t.switchable) ? "切換團隊" : "目前團隊"}</h2>
          {hasTeamSwitch ? <div className="workspace-team-options" aria-label="可切換的示範團隊">{demoTeams.map(team => <button key={team.id} type="button" className={`refined-team-card ${team.id===user?.organizationId?'is-current':''}`} aria-label={`${team.name}，${team.role}${team.id===user?.organizationId?'，目前團隊':''}`} aria-pressed={team.id===user?.organizationId} onClick={()=>void selectTeam(team.id)}><span className="workspace-mark">{workspaceMark(team.name)}</span><span><strong>{team.name}</strong><small>{team.role}</small></span><WorkIcon name={team.id===user?.organizationId?'check':'chevron'} /></button>)}</div> : <div className="mock-team-current"><span className="workspace-mark">{workspaceMark(organizationName)}</span><div><strong>{organizationName}</strong><small>{user ? roleLevelNameOf(user) : ''}</small></div><WorkIcon name="check" /></div>}
          {isFormalMode && memberships.isError && <p role="alert" className="muted">團隊清單讀取失敗 <button type="button" className="btn btn-ghost" onClick={()=>void memberships.refetch()}>重試</button></p>}
          {isFormalMode && otherMemberships.map(team=><button type="button" key={team.id} className="refined-team-card" disabled={switching || !team.switchable} onClick={()=>void selectTeam(team.id)}><span className="workspace-mark">{workspaceMark(team.name ?? '團隊')}</span><span><strong>{team.name ?? '團隊名稱未確認'}</strong><small>{team.role}{!team.switchable?' · 尚未啟用':''}</small></span><WorkIcon name={team.switchable?"chevron":"lock"} /></button>)}
          {hasTeamSwitch && <small className="muted">本機雙團隊示範，資料不會連到正式網站。</small>}
          {organizationQuery.error && <p className="operation-feedback is-error" role="alert">無法讀取團隊名稱</p>}
          {switching && <p role="status">正在安全切換團隊…</p>}
          {teamSwitchError && <p className="operation-feedback is-error" role="alert">{teamSwitchError}</p>}
          <NavLink className="mock-more-item" to="/manage-teams" onClick={()=>teamDialog.current?.close()}><WorkIcon name="team" /> 管理我的團隊 <WorkIcon name="chevron" /></NavLink>
          {workspaceRouteAllowed(user,'/access') && <NavLink className="mock-more-item" to="/access" onClick={()=>teamDialog.current?.close()}><WorkIcon name="team" /> 管理團隊成員 <WorkIcon name="chevron" /></NavLink>}{isBossLike(user) && <NavLink className="mock-more-item" to="/settings" onClick={()=>teamDialog.current?.close()}><WorkIcon name="settings" /> 團隊設定 <WorkIcon name="chevron" /></NavLink>}
          <button className="btn btn-ghost" disabled={isLoggingOut} type="button" onClick={()=>void onLogout()}><WorkIcon name="logout" /> 登出</button>
          <button type="button" className="btn btn-steel" onClick={()=>teamDialog.current?.close()}>關閉</button>
        </div>
      </dialog>
      <Outlet />
      <AnnouncementPopup />

      {user ? (
        <nav className="bottom-nav" aria-label="主要導覽" style={{ gridTemplateColumns: `repeat(${navigation.length}, minmax(0, 1fr))` }}>
          {navigation.map(item => (
            <Link key={item.path} to={item.path} className={activePath === item.path ? 'active' : undefined} aria-current={activePath === item.path ? 'page' : undefined}><WorkIcon name={item.path === '/' && item.label === '打卡' ? 'clock' : workIconForPath(item.path)} /><span>{item.label}</span></Link>
          ))}
        </nav>
      ) : null}
    </div>
  )
}
