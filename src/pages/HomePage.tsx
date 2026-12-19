import { TeamStorageUsage } from '@/components/TeamStorageUsage'
import { attendanceStateLabel, clockInAddressLabel, clockResultMessage } from '@/domain/attendanceDisplay'
import { useAttendanceAction } from '@/hooks/useAttendanceAction'
import { WorkIcon } from '@/components/WorkIcon'
import { WorkspaceCover } from '@/components/WorkspaceCover'
import { salarySettlementReminder } from '@/domain/salarySettlementReminder'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { isBossLike, permissionRoleOf } from '@/domain/roleGroups'
import { hasFeature } from '@/domain/featureAccess'
import { selectOpenSites } from '@/domain/siteStatus'
import { useAttendance } from '@/hooks/useAttendance'
import { useFieldFinance } from '@/hooks/useFieldFinance'
import { useNotices, noticeKeys } from '@/hooks/useNotices'
import { useSites } from '@/hooks/useSites'
import { useTeam } from '@/hooks/useTeam'
import { useUser } from '@/hooks/useUser'
import { isFormalMode } from '@/lib/dataMode'
import { formatTaipei } from '@/lib/time'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { useEffect, useRef, useState } from 'react'

export function HomePage() {
  const { user, isDemoMode, isFormalMode: formal } = useUser()
  const canSites = hasFeature(user,'sites')
  const canExpenses = hasFeature(user,'expenses')
  const canTodos = hasFeature(user,'todos')
  const { sites, isLoading: sitesLoading, error: sitesError } = useSites({enabled:canSites})
  const openSites = selectOpenSites(canSites ? sites.filter(s=>s.organizationId===user?.organizationId) : [])
  const { todos, isLoading: noticesLoading, error: noticesError } = useNotices(user?.id)
  const queryClient = useQueryClient()
  const warrantyChecked = useRef(false)
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    if (!user || !canSites || !isFormalMode() || warrantyChecked.current) return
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
  }, [queryClient, user, canSites])

  const { expenses, receipts, ledgerLoading, ledgerError } = useFieldFinance(canExpenses ? user?.id : undefined)
  const {
    openShift,
    clockIn,
    clockOut,
    isClockingIn,
    isClockingOut,
    isLoading, isRefreshing, error: attendanceQueryError, refreshStatus, isLoadingAddress, addressError,
  } = useAttendance(hasFeature(user,'attendance') ? user?.id : undefined)

  const action = useAttendanceAction()
  const attendanceLoading = isLoading || isRefreshing
  const canClock = hasFeature(user, 'attendance')
  const busy = !canClock || action.running || isClockingIn || isClockingOut || attendanceLoading || Boolean(attendanceQueryError)
  const stateLabel = attendanceStateLabel({ loading: attendanceLoading, error: attendanceQueryError, openShift })
  const isBoss = isBossLike(user)
  const isManager = isBoss || Boolean(user && permissionRoleOf(user) === 'admin')
  const team = useTeam(isManager && canClock)
  const salaryReminder = salarySettlementReminder(now,isBoss)
  const pendingExpenses = expenses.filter((e) => canExpenses && e.organizationId===user?.organizationId && e.status === 'pending_review')
  const pendingReceipts = receipts.filter((e) => canExpenses && e.organizationId===user?.organizationId && e.status === 'pending_confirm')
  const myPendingExpenses = expenses.filter(
    (e) => canExpenses && e.organizationId===user?.organizationId && e.reportedBy === user?.id && e.status === 'pending_review',
  ).length
  const myPendingReceipts = receipts.filter(
    (r) => canExpenses && r.organizationId===user?.organizationId && r.reportedBy === user?.id && r.status === 'pending_confirm',
  ).length

  const currentSiteName = openShift?.siteId
    ? sites.find((s) => s.id === openShift.siteId)?.name ?? '未知工地'
    : null

  const hour = Number(formatTaipei(now, 'HH'))
  const greeting = hour < 12 ? '早安' : hour < 18 ? '午安' : '晚安'

  return (
    <div className="stack fade-up workspace-home mock-home">
      <WorkspaceCover key={`${user?.organizationId ?? ''}:${user?.id ?? ''}`} account={`${user?.organizationId ?? ''}:${user?.id ?? ''}`} editable={Boolean(user && (isDemoMode || formal))} formalUserId={formal ? user?.id : undefined}>
        <div>
          <h1>{greeting}，{user?.name ?? '師傅'}</h1>
          <p>{formatTaipei(now, 'yyyy 年 M 月 d 日 EEEE')}</p>
        </div>

      </WorkspaceCover>
      {canClock && <section className="panel stack workspace-attendance">
        <div className="workspace-attendance-row">
          <div className="workspace-attendance-status">
            <span className={`workspace-status-icon ${openShift && !attendanceLoading && !attendanceQueryError ? 'is-working' : ''}`}><WorkIcon name="team" /></span>
            <div><small>目前狀態</small><strong>{stateLabel}</strong></div>
          </div>
          {openShift ? (
            <button type="button" className="clock-btn out" disabled={busy} onClick={() => { if (!busy) void action.run(async () => clockResultMessage('下班', await clockOut())) }}>
              <WorkIcon name="clockOut" /> {isClockingOut ? '下班打卡中…' : '下班打卡'}
            </button>
          ) : (
            <button type="button" className="clock-btn in" disabled={busy} onClick={() => { if (!busy) void action.run(async () => clockResultMessage('上班', await clockIn())) }}>
              <WorkIcon name="clockIn" /> {isClockingIn ? '上班打卡中…' : '一鍵上班'}
            </button>
          )}
        </div>
        {openShift && !attendanceLoading && !attendanceQueryError ? <div className="workspace-shift-details">
          <span><WorkIcon name="clock" />{formatTaipei(openShift.clockInAt, 'HH:mm')} 上班</span>
          <span><WorkIcon name="site" />{currentSiteName ?? '尚未指定工地'}</span>
          <span className="workspace-shift-address"><WorkIcon name="pin" />{clockInAddressLabel(openShift, isLoadingAddress, addressError)}</span>
        </div> : null}
        {action.message && <p className="attendance-feedback is-success" role="status">{action.message}</p>}
        {action.error && <p className="attendance-feedback is-error" role="alert">{action.error}</p>}
        {attendanceQueryError && <div className="attendance-feedback is-error" role="alert"><span>{attendanceQueryError.message}</span><button type="button" className="btn btn-ghost" disabled={attendanceLoading || action.running} onClick={() => void refreshStatus()}>重新讀取</button></div>}
        {!isBoss && <Link className="mock-inline-link" to="/attendance">出勤月曆及更正 <WorkIcon name="chevron" /></Link>}
      </section>}

      {(hasFeature(user,'expenses') || hasFeature(user,'photos') || hasFeature(user,'sites')) ? (
        <section className="panel stack mock-quick-panel">
          <h2 className="workspace-section-title">現場快捷操作</h2>
          <div className="workspace-shortcuts">
            {hasFeature(user,"expenses") && <Link to="/expenses?focus=expense"><WorkIcon name="expense" /><span>我花錢了</span></Link>}
            {hasFeature(user,"expenses") && <Link to="/expenses?focus=receipt"><WorkIcon name="income" /><span>我收錢了</span></Link>}
            {hasFeature(user, 'photos') ? <Link to="/photos"><WorkIcon name="camera" /><span>拍照</span></Link> : null}
            {hasFeature(user,"sites") && <Link to="/reports"><WorkIcon name="document" /><span>今日回報</span></Link>}
          </div>
        </section>
      ) : null}

      {canClock && canSites && !attendanceLoading && !attendanceQueryError && openShift && !openShift.siteId ? (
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
      {isManager ? (
        <section className="stack">
          <div className="workspace-metrics">
            {canClock && <Link className="workspace-metric" to="/team"><WorkIcon name="team" /><span>今日出勤<strong>{team.isLoading || team.error ? "—" : team.members.filter(m=>m.clockedIn).length} <small>人</small></strong></span><WorkIcon name="chevron" /></Link>}
            {canSites && <Link className="workspace-metric" to="/sites"><WorkIcon name="site" /><span>進行中工程<strong>{sitesLoading || sitesError ? '—' : openSites.length}</strong></span><WorkIcon name="chevron" /></Link>}
            {canTodos && <Link className="workspace-metric" to="/todos"><WorkIcon name="checklist" /><span>待辦事項<strong>{noticesLoading || noticesError ? '—' : todos.length}</strong></span><WorkIcon name="chevron" /></Link>}
            {isBoss && canExpenses && <Link className="workspace-metric is-pending" to="/expenses?view=pending"><WorkIcon name="document" /><span>待審核<strong>{ledgerLoading || ledgerError ? '—' : pendingExpenses.length + pendingReceipts.length}</strong></span><WorkIcon name="chevron" /></Link>}
          </div>
        </section>
      ) : (canExpenses || canSites) ? (
        <section className="panel stack">
          <strong>我的回報</strong>
          {canExpenses && <p className="muted" style={{ margin: 0 }}>{ledgerLoading || ledgerError ? '收支資料尚未確認' : `待審核支出 ${myPendingExpenses} · 待確認收款 ${myPendingReceipts}`}</p>}
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {canExpenses && <Link className="btn btn-steel" to="/expenses">支出／收款</Link>}
            {canSites && <Link className="btn btn-ghost" to="/sites">我的工地</Link>}
          </div>
        </section>
      ) : null}

      {isManager && formal && <TeamStorageUsage user={user} formal={formal} />}
      {isManager && canSites && !sitesLoading && !sitesError && openSites.length > 0 ? (
        <section className="panel stack workspace-recent-sites">
          <div className="row between"><h2 className="workspace-section-title">未結案工地</h2><Link to="/sites">查看全部 <WorkIcon name="chevron" /></Link></div>
          {openSites.slice(0, 3).map(site => <Link className="workspace-site-row" key={site.id} to={`/sites/${site.id}`}>
            <span className="workspace-menu-icon"><WorkIcon name="site" /></span>
            <span><strong>{site.name}</strong><small>{site.kind === 'formal' ? '正式工程' : '臨時維修'}{site.address ? ` · ${site.address}` : ''}</small></span>
            <WorkIcon name="chevron" />
          </Link>)}
        </section>
      ) : null}
      {isManager && canTodos ? <section className="panel stack">
        <div className="row between">
          <strong>今日待辦</strong>
          <Link to="/todos">全部</Link>
        </div>
        {noticesLoading ? <p role="status">讀取待辦中…</p> : noticesError ? <p role="alert">待辦資料尚未確認，請重新整理。</p> : todos.length === 0 ? (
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
