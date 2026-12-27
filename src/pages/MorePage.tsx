import { LogoutButton } from '@/components/LogoutButton'
import { WorkIcon, workIconForPath } from '@/components/WorkIcon'
import { Link } from 'react-router-dom'
import { usePlatformOperator } from '@/hooks/usePlatformOperator'
import { workspaceRouteAllowed } from '@/domain/workspaceRouteAccess'
import { MORE_MENU } from '@/domain/rules'
import { useNotices } from '@/hooks/useNotices'
import { useUser } from '@/hooks/useUser'

const labels: Record<string, string> = {
  '/todos': '待辦中心',
  '/quotes': '報價管理',
  '/my-salary': '我的薪資',
  '/access': '團隊成員',
  '/settings': '團隊設定',
}

export function MorePage() {
  const { user } = useUser()
  const { unreadCount } = useNotices(user?.id)
  const platformOperator = usePlatformOperator(user)

  const groups = MORE_MENU.filter(group => group.id !== 'personal').map(group => ({
    ...group,
    items: group.items.filter(item => workspaceRouteAllowed(user, item.path)),
  })).filter(group => group.items.length > 0)

  return <div className="stack fade-up workspace-more mock-workspace mock-more">
    <h1>更多</h1>
    <section className="more-menu-group stack" aria-labelledby="more-account-heading">
      <h2 className="more-menu-heading" id="more-account-heading">團隊與帳號</h2>
      <div className="panel mock-more-list">
        <Link className="more-menu-item" to="/manage-teams"><span className="mock-row-icon"><WorkIcon name="team" /></span><span className="workspace-menu-label">我的團隊</span><WorkIcon name="chevron" /></Link>
        <Link className="more-menu-item" to="/manage-teams?join=1"><span className="mock-row-icon"><WorkIcon name="plus" /></span><span className="workspace-menu-label">輸入邀請碼</span><WorkIcon name="chevron" /></Link>
        <Link className="more-menu-item" to="/profile"><span className="mock-row-icon"><WorkIcon name="person" /></span><span className="workspace-menu-label">個人中心</span><WorkIcon name="chevron" /></Link>
        <div className="more-logout"><LogoutButton /></div>
      </div>
    </section>
    {groups.map(group => <section className="more-menu-group stack" key={group.id} aria-labelledby={`more-${group.id}-heading`}>
      <h2 className="more-menu-heading" id={`more-${group.id}-heading`}>{group.id === 'management' ? '團隊管理' : group.label}</h2>
      <div className="panel mock-more-list">
        {group.items.map(item => <Link key={item.id} className="more-menu-item" to={item.path}>
          <span className={`mock-row-icon mock-icon-${item.id}`}><WorkIcon name={workIconForPath(item.path)} /></span>
          <span className="workspace-menu-label">{labels[item.path] ?? item.label}</span>
          {item.path === '/notifications' && unreadCount > 0 && <span className="badge pending">{unreadCount}</span>}
          <WorkIcon name="chevron" />
        </Link>)}
        {group.id === 'work' && <Link className="more-menu-item" to="/liff"><span className="mock-row-icon"><WorkIcon name="chat" /></span><span className="workspace-menu-label">LINE 工作選單</span><WorkIcon name="chevron" /></Link>}
      </div>
    </section>)}
    {platformOperator.allowed && <section className="more-menu-group stack" aria-labelledby="more-platform-heading">
      <h2 className="more-menu-heading" id="more-platform-heading">平台維護</h2>
      <div className="panel mock-more-list">
        <Link className="more-menu-item" to="/platform-line-menu"><span className="mock-row-icon"><WorkIcon name="chat" /></span><span className="workspace-menu-label">LINE 圖文選單管理</span><WorkIcon name="chevron" /></Link>
        <Link className="more-menu-item" to="/nlp-training"><span className="mock-row-icon"><WorkIcon name="chat" /></span><span className="workspace-menu-label">語意培訓中心</span><WorkIcon name="chevron" /></Link>
        <Link className="more-menu-item" to="/nlp-test"><span className="mock-row-icon"><WorkIcon name="chat" /></span><span className="workspace-menu-label">語意測試</span><WorkIcon name="chevron" /></Link>
      </div>
    </section>}
    <section className="panel mock-more-list" aria-label="法律文件">
      <a className="more-menu-item" href="/privacy.html"><span className="mock-row-icon"><WorkIcon name="shield" /></span><span className="workspace-menu-label">隱私政策草案</span><WorkIcon name="chevron" /></a>
      <a className="more-menu-item" href="/terms.html"><span className="mock-row-icon"><WorkIcon name="shield" /></span><span className="workspace-menu-label">服務條款草案</span><WorkIcon name="chevron" /></a>
    </section>
  </div>
}
