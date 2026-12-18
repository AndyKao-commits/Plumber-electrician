import { WorkIcon } from '@/components/WorkIcon'
import { salarySettlementReminder } from '@/domain/salarySettlementReminder'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { isBossLike } from '@/domain/roleGroups'
import { hasFeature } from '@/domain/featureAccess'
import { selectOpenSites } from '@/domain/siteStatus'
import { useAttendance } from '@/hooks/useAttendance'
import { useFieldFinance } from '@/hooks/useFieldFinance'
import { useNotices, noticeKeys } from '@/hooks/useNotices'
import { useSites } from '@/hooks/useSites'
import { useUser } from '@/hooks/useUser'
import { isFormalMode } from '@/lib/dataMode'
import { formatTaipei } from '@/lib/time'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { useEffect, useRef, useState } from 'react'

export function HomePage() {
  const { user } = useUser()
  const { sites, isLoading: sitesLoading, error: sitesError } = useSites()
  const openSites = selectOpenSites(sites)
  const { todos, unreadCount } = useNotices(user?.id)
  const queryClient = useQueryClient()
  const warrantyChecked = useRef(false)
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    if (!user || !isFormalMode() || warrantyChecked.current) return
    warrantyChecked.current = true
    void runOnlineOperation(assertConnected => supabaseRepos.ensureWarrantyNotices(user, 30, assertConnected))
      .then((n) => {
        if (n > 0) {
          void queryClient.invalidateQueries({
            queryKey: noticeKeys.list(user.id),
          })
        }
      })
      .catch(() => {
        /* non-blocking */
      })
  }, [queryClient, user])

  const { expenses, receipts } = useFieldFinance(user?.id)
  const {
    openShift,
    clockIn,
    clockOut,
    isClockingIn,
    isClockingOut,
  } = useAttendance(user?.id)

  const busy = isClockingIn || isClockingOut
  const isBoss = isBossLike(user)
  const salaryReminder = salarySettlementReminder(now,isBoss)
  const pendingExpenses = expenses.filter((e) => e.status === 'pending_review')
  const pendingReceipts = receipts.filter((e) => e.status === 'pending_confirm')
  const myPendingExpenses = expenses.filter(
    (e) => e.reportedBy === user?.id && e.status === 'pending_review',
  ).length
  const myPendingReceipts = receipts.filter(
    (r) => r.reportedBy === user?.id && r.status === 'pending_confirm',
  ).length

  const currentSiteName = openShift?.siteId
    ? sites.find((s) => s.id === openShift.siteId)?.name ?? '未知工地'
    : null

  const hour = Number(formatTaipei(now, 'HH'))
  const greeting = hour < 12 ? '早安' : hour < 18 ? '午安' : '晚安'

  return (
    <div className="stack fade-up workspace-home">
      <section className="workspace-welcome">
        <div>
          <h1>{greeting}，{user?.name ?? '師傅'}</h1>
          <p>{formatTaipei(now, 'yyyy 年 M 月 d 日 EEEE')}</p>
        </div>
        <time className="workspace-time" dateTime={now.toISOString()}>{formatTaipei(now, 'HH:mm')}</time>
      </section>
      <section className="panel stack workspace-attendance">
        <div className="workspace-attendance-row">
          <div className="workspace-attendance-status">
            <span className={`workspace-status-icon ${openShift ? 'is-working' : ''}`}><WorkIcon name="clock" /></span>
            <div><small>目前狀態</small><strong>{openShift ? '上班中' : '未上班'}</strong></div>
          </div>
          {openShift ? (
            <button type="button" className="clock-btn out" disabled={busy} onClick={() => void clockOut()}>
              {isClockingOut ? '下班打卡中…' : '下班打卡'}
            </button>
          ) : (
            <button type="button" className="clock-btn in" disabled={busy} onClick={() => void clockIn()}>
              {isClockingIn ? '上班打卡中…' : '一鍵上班'}
            </button>
          )}
        </div>
        {openShift ? <div className="workspace-shift-details">
          <span><WorkIcon name="clock" />{formatTaipei(openShift.clockInAt, 'HH:mm')} 上班</span>
          <span><WorkIcon name="pin" />{currentSiteName ?? '尚未指定工地'}</span>
        </div> : null}
        <div className="workspace-card-footer">
          {!isBoss ? <Link to="/attendance">出勤紀錄與補打卡 <WorkIcon name="chevron" /></Link> : null}
          <Link to="/notifications">通知 {unreadCount}</Link>
        </div>
      </section>

      {!isBoss ? (
        <section className="panel stack">
          <h2 className="workspace-section-title">現場快捷操作</h2>
          <div className="workspace-shortcuts">
            <Link to="/expenses?focus=expense"><WorkIcon name="expense" /><span>我花錢了</span></Link>
            <Link to="/expenses?focus=receipt"><WorkIcon name="income" /><span>我收錢了</span></Link>
            {hasFeature(user, 'photos') ? <Link to="/photos"><WorkIcon name="camera" /><span>拍照</span></Link> : null}
            <Link to="/reports"><WorkIcon name="document" /><span>今日回報</span></Link>
          </div>
          <Link to="/sites">我的工地</Link>
        </section>
      ) : null}

      {openShift && !openShift.siteId ? (
        <section className="panel stack">
          <strong>補登目前工地</strong>
          <p className="muted" style={{ margin: 0 }}>
            已於 {formatTaipei(openShift.clockInAt, 'HH:mm')}{' '}
            上班。選正在施工的工地：
          </p>
          <div className="stack">
            {openSites.slice(0, 4).map((site) => (
              <Link key={site.id} className="site-link" to={`/sites/${site.id}`}>
                <h3>{site.name}</h3>
                <p>
                  {site.kind === 'formal' ? '正式工程' : '臨時維修'}
                  {site.address ? ` · ${site.address}` : ''}
                </p>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {salaryReminder ? <section className="panel stack"><strong>薪資結算提醒</strong><p className="muted">請確認 {salaryReminder.year} 年 {salaryReminder.month} 月薪資明細及發放狀態。</p><Link className="btn btn-steel" to={`/salary?year=${salaryReminder.year}&month=${salaryReminder.month}`}>前往薪資管理</Link></section> : null}
      {isBoss ? (
        <section className="stack">
          <h2 className="workspace-section-title">今天要處理</h2>
          <div className="workspace-metrics">
            <Link className="workspace-metric" to="/team"><WorkIcon name="team" /><span>今日團隊<strong>查看</strong></span><WorkIcon name="chevron" /></Link>
            <Link className="workspace-metric" to="/sites"><WorkIcon name="site" /><span>未結案工地<strong>{sitesLoading || sitesError ? '—' : openSites.length}</strong></span><WorkIcon name="chevron" /></Link>
            <Link className="workspace-metric" to="/todos"><WorkIcon name="checklist" /><span>待辦事項<strong>{todos.length}</strong></span><WorkIcon name="chevron" /></Link>
            <Link className="workspace-metric is-pending" to="/expenses?view=pending"><WorkIcon name="document" /><span>待審核支出<strong>{pendingExpenses.length}</strong></span><WorkIcon name="chevron" /></Link>
            <Link className="workspace-metric is-pending" to="/expenses?view=pending"><WorkIcon name="income" /><span>待確認收款<strong>{pendingReceipts.length}</strong></span><WorkIcon name="chevron" /></Link>
          </div>
        </section>
      ) : (
        <section className="panel stack">
          <strong>我的回報</strong>
          <p className="muted" style={{ margin: 0 }}>
            待審核支出 {myPendingExpenses} · 待確認收款 {myPendingReceipts}
          </p>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Link className="btn btn-steel" to="/expenses">
              支出／收款
            </Link>
            <Link className="btn btn-ghost" to="/sites">
              我的工地
            </Link>
          </div>
        </section>
      )}

      {isBoss && !sitesLoading && !sitesError && openSites.length > 0 ? (
        <section className="panel stack workspace-recent-sites">
          <div className="row between"><h2 className="workspace-section-title">未結案工地</h2><Link to="/sites">查看全部 <WorkIcon name="chevron" /></Link></div>
          {openSites.slice(0, 3).map(site => <Link className="workspace-site-row" key={site.id} to={`/sites/${site.id}`}>
            <span className="workspace-menu-icon"><WorkIcon name="site" /></span>
            <span><strong>{site.name}</strong><small>{site.kind === 'formal' ? '正式工程' : '臨時維修'}{site.address ? ` · ${site.address}` : ''}</small></span>
            <WorkIcon name="chevron" />
          </Link>)}
        </section>
      ) : null}
      {isBoss ? <section className="panel stack">
        <div className="row between">
          <strong>今日待辦</strong>
          <Link to="/todos">全部</Link>
        </div>
        {todos.length === 0 ? (
          <div className="empty">目前沒有待辦</div>
        ) : (
          todos.slice(0, 5).map((todo) => (
            <Link
              key={todo.id}
              className="site-link"
              to={todo.href || '/todos'}
            >
              <h3>{todo.title}</h3>
              <p>{todo.detail}</p>
            </Link>
          ))
        )}
      </section> : null}
    </div>
  )
}
