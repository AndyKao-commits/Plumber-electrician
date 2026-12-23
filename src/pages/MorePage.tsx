import { WorkIcon, workIconForPath } from '@/components/WorkIcon'
import { Link } from 'react-router-dom'
import { usePlatformOperator } from '@/hooks/usePlatformOperator'
import { workspaceRouteAllowed } from '@/domain/workspaceRouteAccess'
import { MORE_MENU } from '@/domain/rules'
import { useNotices } from '@/hooks/useNotices'
import { useUser } from '@/hooks/useUser'

export function MorePage() {
  const { user } = useUser()
  const { unreadCount } = useNotices(user?.id)
  const isBoss = usePlatformOperator(user).allowed

  const groups = MORE_MENU.map((group) => ({
    ...group,
    items: group.items.filter(item=>workspaceRouteAllowed(user,item.path)),
  })).filter((group) => group.items.length > 0)

  const order = ['/todos','/notifications','/photos','/reports','/quotes','/salary','/my-salary','/team','/profile','/access','/settings','/announcements','/audit']
  const rank = (path: string) => { const index = order.indexOf(path); return index < 0 ? order.length : index }
  const items = groups.flatMap(group=>[...group.items]).sort((a,b)=>rank(a.path)-rank(b.path))
  return <div className="stack fade-up workspace-more mock-workspace mock-more">
    <h1>更多</h1>
    <section className="panel mock-more-list">
      {items.map(item=><Link key={item.id} className="more-menu-item" to={item.path}>
        <span className={`mock-row-icon mock-icon-${item.id}`}><WorkIcon name={workIconForPath(item.path)} /></span>
        <span className="workspace-menu-label">{item.path==='/todos'?'待辦中心':item.path==='/my-salary'?'我的薪資':item.path==='/quotes'?'報價管理':item.path==='/access'?'帳號與管理':item.path==='/settings'?'團隊設定':item.label}</span>
        {item.path==='/notifications'&&unreadCount>0?<span className="badge pending">{unreadCount}</span>:null}
        <WorkIcon name="chevron" />
      </Link>)}
      <Link className="more-menu-item" to="/liff"><span className="mock-row-icon"><WorkIcon name="chat" /></span><span className="workspace-menu-label">LINE 工作選單</span><WorkIcon name="chevron" /></Link>
      <Link className="more-menu-item" to="/manage-teams"><span className="mock-row-icon"><WorkIcon name="team" /></span><span className="workspace-menu-label">管理我的團隊</span><WorkIcon name="chevron" /></Link>
      <a className="more-menu-item" href="/privacy.html"><span className="mock-row-icon"><WorkIcon name="shield" /></span><span className="workspace-menu-label">隱私政策草案</span><WorkIcon name="chevron" /></a>
      <a className="more-menu-item" href="/terms.html"><span className="mock-row-icon"><WorkIcon name="shield" /></span><span className="workspace-menu-label">服務條款草案</span><WorkIcon name="chevron" /></a>
      {isBoss && <><Link className="more-menu-item" to="/nlp-training"><span className="mock-row-icon"><WorkIcon name="chat" /></span><span className="workspace-menu-label">語意培訓中心</span><WorkIcon name="chevron" /></Link>
      <Link className="more-menu-item" to="/nlp-test"><span className="mock-row-icon"><WorkIcon name="chat" /></span><span className="workspace-menu-label">語意測試</span><WorkIcon name="chevron" /></Link></>}
    </section>
  </div>
}
