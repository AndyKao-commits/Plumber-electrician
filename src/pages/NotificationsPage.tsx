import { useWorkAction } from '@/hooks/useWorkAction'
import { workspaceRouteAllowed } from '@/domain/workspaceRouteAccess'
import { useState } from 'react'
import { WorkIcon } from '@/components/WorkIcon'
import { TestPhoneNotification } from '@/components/TestPhoneNotification'
import { Link } from 'react-router-dom'
import { useNotices } from '@/hooks/useNotices'
import { useUser } from '@/hooks/useUser'
import { formatTaipei } from '@/lib/time'

export function NotificationsPage() {
  const { user } = useUser()
  const {
    notices, isLoading, error, refetch,
    markRead,
    complete,
    deleteNotice,
    clearReadNotices,
    isClearingRead,
    isDeleting,
  } = useNotices(user?.id)

  const [filter,setFilter] = useState<'all'|'unread'|'todo'|'notice'|'read'>('all')
  const [expanded,setExpanded] = useState<string|null>(null)
  const action=useWorkAction()
  const visible=notices.filter(n=>n.organizationId===user?.organizationId && n.userId===user?.id)
  const unreadCount=visible.filter(n=>n.unread).length
  const readCount=visible.length-unreadCount
  const filtered = visible.filter(n=>filter==='all' || (filter==='unread'&&n.unread) || (filter==='read'&&!n.unread) || n.kind===filter)
  const tabs = [{id:'all',label:'全部'},{id:'unread',label:'未讀'},{id:'todo',label:'待辦'},{id:'notice',label:'通知'},{id:'read',label:'已讀'}] as const
  return (
    <div className="stack fade-up workspace-detail mock-workspace mock-notifications">
      <section className="panel stack">
        <div className="mock-page-title"><h1><WorkIcon name="bell" /> 通知中心</h1><div className="mock-toolbar">
          {!isLoading && !error && unreadCount>0 && <button type="button" className="mock-small-btn" disabled={action.running} onClick={()=>void action.run(async()=>{for(const n of visible.filter(n=>n.unread)) await markRead(n.id);return '已標記全部已讀'})}><WorkIcon name="check" /> 全部已讀</button>}
          {!isLoading && !error && readCount > 0 ? (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={isClearingRead || action.running}
              onClick={() => {
                if (!window.confirm(`清除 ${readCount} 則已讀通知？`)) return
                void action.run(async()=>{await clearReadNotices();return '已清除已讀通知'})
              }}
            >
              <WorkIcon name="trash" /> {isClearingRead ? '清除中…' : '清除已讀'}
            </button>
          ) : null}
          </div>
        </div>
        <div className="mock-tabs" role="group" aria-label="通知分類">{tabs.map(t=><button key={t.id} type="button" aria-pressed={filter===t.id} onClick={()=>setFilter(t.id)}>{t.label}</button>)}</div>
        <details className="mock-notice-settings"><summary>手機通知設定</summary><TestPhoneNotification /></details>
      </section>

      <section className="panel mock-notice-list">
        {action.message && <p role="status" className="operation-feedback is-success">{action.message}</p>}
        {action.error && <p role="alert" className="operation-feedback is-error">{action.error}</p>}
        {isLoading ? <p role="status" className="empty">讀取通知中…</p> : error ? <div className="stack"><p role="alert" className="operation-feedback is-error">通知讀取失敗，請重新讀取。</p><button className="btn btn-ghost" type="button" onClick={()=>void refetch()}>重新讀取</button></div> : filtered.length === 0 ? (
          <div className="panel empty">目前沒有通知</div>
        ) : (
          filtered.map((notice) => (
            <div key={notice.id} className={`panel stack workspace-notice${notice.unread ? " is-unread" : ""}`}>
              <button type="button" className="mock-notice-summary" aria-expanded={expanded===notice.id} onClick={()=>setExpanded(expanded===notice.id?null:notice.id)}>
                <span className="mock-row-icon"><WorkIcon name={notice.kind==='todo'?'checklist':'bell'} /></span>
                <span className="mock-notice-text"><span className="mock-notice-title"><span className="badge steel">{notice.kind==='todo'?'待辦':'通知'}</span><strong>{notice.title}</strong></span><small>{notice.detail}</small></span>
                <span className="mock-notice-date">{formatTaipei(notice.createdAt,'MM/dd HH:mm')}{notice.unread?<i aria-label="未讀"/>:null}</span>
              </button>
              {expanded===notice.id && <div className="mock-notice-expanded"><p>{notice.detail}</p>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {notice.unread ? (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={action.running} onClick={()=>void action.run(async()=>{await markRead(notice.id);return '已標記已讀'})}
                  >
                    <WorkIcon name="check" /> 標為已讀
                  </button>
                ) : (
                  <span className="badge ok">已讀</span>
                )}
                {notice.kind === 'todo' && notice.status === 'open' ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={action.running} onClick={()=>void action.run(async()=>{await complete(notice.id);return '待辦已完成'})}
                  >
                    <WorkIcon name="check" /> 完成待辦
                  </button>
                ) : null}
                {notice.href && workspaceRouteAllowed(user,notice.href) ? (
                  <Link className="btn btn-ghost" to={notice.href}>
                    <WorkIcon name="right" /> 開啟
                  </Link>
                ) : null}
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={isDeleting || action.running}
                  onClick={() => {
                    if (!window.confirm('刪除此通知？')) return
                    void action.run(async()=>{await deleteNotice(notice.id);return '通知已刪除'})
                  }}
                >
                  <WorkIcon name="trash" /> 刪除
                </button>
              </div></div>}
            </div>
          ))
        )}
      </section>
    </div>
  )
}
