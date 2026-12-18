import { WorkIcon, workIconForPath } from '@/components/WorkIcon'
import { Link } from 'react-router-dom'
import { isBossLike } from '@/domain/roleGroups'
import { hasFeature } from '@/domain/featureAccess'
import { MORE_MENU } from '@/domain/rules'
import { useNotices } from '@/hooks/useNotices'
import { useUser } from '@/hooks/useUser'

export function MorePage() {
  const { user } = useUser()
  const { unreadCount, todos } = useNotices(user?.id)
  const isBoss = isBossLike(user)

  const groups = MORE_MENU.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      const bossOnly = 'bossOnly' in item && item.bossOnly
      if (bossOnly && !isBoss) return false
      if ('feature' in item && !hasFeature(user, item.feature)) return false
      return true
    }),
  })).filter((group) => group.items.length > 0)

  return (
    <div className="stack fade-up workspace-more">
      <section className="workspace-more-title">
        <div className="row between">
          <div>
            <h1>更多</h1>
            <p className="muted" style={{ margin: '4px 0 0' }}>
              待辦 {todos.length} 件
            </p>
          </div>
          <Link to="/notifications" className="badge steel">
            通知 {unreadCount}
          </Link>
        </div>
      </section>

      {isBoss && (
        <section className="panel stack more-menu-group">
          <h2 className="more-menu-heading">語意培訓</h2>
          <Link className="more-menu-item" to="/nlp-training">
            <span className="workspace-menu-icon"><WorkIcon name="chat" /></span><span className="workspace-menu-label">語意培訓中心</span><span className="badge steel">管理員</span>
            <WorkIcon name="chevron" />
          </Link>
        </section>
      )}
      {groups.map((group) => (
        <section key={group.id} className="panel stack more-menu-group">
          <h2 className="more-menu-heading">{group.label}</h2>
          <div>
            {group.items.map((item) => (
              <Link key={item.id} className="more-menu-item" to={item.path}>
                <span className="workspace-menu-icon"><WorkIcon name={workIconForPath(item.path)} /></span>
                <span className="workspace-menu-label">{item.label}</span>
                {'bossOnly' in item && item.bossOnly ? <span className="badge steel">管理員</span> : null}
                <WorkIcon name="chevron" />
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
