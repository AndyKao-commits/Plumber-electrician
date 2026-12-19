import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { attendanceStateLabel, clockInAddressLabel, clockResultMessage } from '@/domain/attendanceDisplay'
import { hasFeature } from '@/domain/featureAccess'
import { useAttendanceAction } from '@/hooks/useAttendanceAction'
import { LiffFrame } from '@/components/LiffFrame'
import { WorkIcon } from '@/components/WorkIcon'
import { selectOpenSites } from '@/domain/siteStatus'
import { getAddressPosition, useAttendance } from '@/hooks/useAttendance'
import { useSites } from '@/hooks/useSites'
import { useUser } from '@/hooks/useUser'
import { formatTaipei, taipeiDateString } from '@/lib/time'
import { runOnlineOperation } from '@/lib/onlineOperation'

type PositionPreview = { status: 'idle' | 'loading' | 'ready' | 'error'; address: string }

export function LiffAttendancePage() {
  const { user } = useUser()
  const { sites } = useSites()
  const openSites = useMemo(() => selectOpenSites(sites), [sites])
  const {
    openShift, history = [], isLoadingHistory, historyError,
    isLoading, isRefreshing, isLoadingAddress, addressError, refreshStatus,
    error: attendanceError, clockIn, clockOut, assignSite,
    isClockingIn, isClockingOut, isAssigningSite,
  } = useAttendance(user?.id)
  const action = useAttendanceAction()
  const loading = isLoading || isRefreshing
  const busy = action.running || isClockingIn || isClockingOut || isAssigningSite || loading || Boolean(attendanceError)
  const stateLabel = attendanceStateLabel({ loading, error: attendanceError, openShift })
  const [now, setNow] = useState(() => new Date())
  const [position, setPosition] = useState<PositionPreview>({ status: 'idle', address: '' })
  const [positionRequest, setPositionRequest] = useState(0)
  const allowed = hasFeature(user, 'attendance')
  const userId = user?.id
  const organizationId = user?.organizationId
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  // Display-only GPS preview. Each actual clock action obtains a fresh fix and
  // resolved address using the existing attendance mutation, never this preview.
  useEffect(() => {
    if (!userId || !allowed) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      setPosition({ status: 'loading', address: '' })
      void runOnlineOperation(async check => {
      const result = await getAddressPosition()
      check()
      return result.address
    }).then(address => {
      if (!cancelled) setPosition({ status: 'ready', address })
    }).catch(error => {
      if (!cancelled) setPosition({ status: 'error', address: error instanceof Error ? error.message : '無法取得目前位置' })
    })
    }, 0)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [userId, organizationId, allowed, positionRequest])

  const day = taipeiDateString(now)
  const today = history.filter(row => taipeiDateString(row.clockInAt) === day || (row.clockOutAt && taipeiDateString(row.clockOutAt) === day))
  const latest = openShift ?? today[0]
  const canClockIn = !busy && !openShift
  const canClockOut = !busy && Boolean(openShift)
  const runClock = (type: '上班' | '下班') => {
    if ((type === '上班' ? !canClockIn : !canClockOut)) return
    void action.run(async () => clockResultMessage(type, await (type === '上班' ? clockIn() : clockOut())))
  }

  return (
    <LiffFrame title="出勤打卡" liffEntry="attendance" feature="attendance" taskStyle titleIcon="calendar" titleAside={formatTaipei(now, 'M月d日 EEEE')} operationBusy={action.running || isClockingIn || isClockingOut || isAssigningSite}>
      <section className="panel liff-time-card">
        <time className="liff-live-time" dateTime={now.toISOString()}>{formatTaipei(now, 'HH:mm')}</time>
        <span className={`liff-attendance-status ${!loading && !attendanceError && openShift ? 'is-on' : ''}`} role="status"><i aria-hidden="true" />{stateLabel}</span>
        {openShift && <small>上班時間　{formatTaipei(openShift.clockInAt, 'HH:mm')}</small>}
      </section>
      <section className="panel liff-gps-card">
        <WorkIcon name="pin" />
        <div><strong>目前位置</strong><p>{position.status === 'ready' ? position.address : position.status === 'error' ? position.address : position.status === 'loading' ? 'GPS 定位中…' : '打卡時自動取得地址'}</p>
          <small className={position.status === 'ready' ? 'is-success' : position.status === 'error' ? 'is-error' : ''} role="status">{position.status === 'ready' ? <><WorkIcon name="check" /> 定位成功</> : position.status === 'error' ? '請重新定位' : '打卡時自動取得地址'}</small>
        </div>
        <button type="button" className="liff-icon-button" aria-label="重新定位" disabled={position.status === 'loading' || busy} onClick={() => setPositionRequest(n => n + 1)}><WorkIcon name="restore" /></button>
      </section>
      <section className="panel field liff-site-picker">
        <label htmlFor="liff-attendance-site" className="liff-field-label"><WorkIcon name="site" /> 施工工地</label>
        <select id="liff-attendance-site" value={openShift?.siteId ?? ''} disabled={busy || !openShift || !openSites.length}
          onChange={e => { const siteId = e.target.value; if (!busy && openShift && openSites.some(site => site.id === siteId)) void action.run(async () => { await assignSite({ siteId }); return '已指定工地' }) }}>
          <option value="" disabled>{!openShift ? '上班後可指定工地' : '選擇施工工地'}</option>
          {openShift?.siteId && !openSites.some(site => site.id === openShift.siteId) && <option value={openShift.siteId} disabled>{sites.find(site => site.id === openShift.siteId)?.name ?? '目前工地'}</option>}
          {openSites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
        </select>
      </section>
      <div className="liff-clock-actions">
        {openShift
          ? <button type="button" className="clock-btn out liff-large-action" disabled={!canClockOut} onClick={() => runClock('下班')}><WorkIcon name="clockOut" />{isClockingOut ? '下班中…' : '下班打卡'}</button>
          : <button type="button" className="clock-btn in liff-large-action" disabled={!canClockIn} onClick={() => runClock('上班')}><WorkIcon name="clockIn" />{isClockingIn ? '上班中…' : '上班打卡'}</button>}
        {openShift && !busy ? <Link className="btn btn-ghost liff-location-link" to="/liff/location"><WorkIcon name="pin" /> 記錄施工地點</Link> : <button type="button" disabled className="btn btn-ghost liff-location-link"><WorkIcon name="pin" /> 記錄施工地點</button>}
      </div>
      {action.message && <p className="liff-success-note" role="status">{action.message}</p>}
      {action.error && <p className="liff-error-note" role="alert">{action.error}</p>}
      {attendanceError && <div className="attendance-feedback is-error" role="alert"><span>{attendanceError.message}</span><button type="button" className="btn btn-ghost" disabled={loading || action.running} onClick={()=>void refreshStatus()}>重新讀取</button></div>}
      <section className="panel liff-today-card">
        <strong className="liff-field-label"><WorkIcon name="checklist" /> 今日出勤</strong>
        {loading || isLoadingHistory ? <small>讀取出勤紀錄中…</small> : attendanceError || historyError ? <small role="alert">無法確認出勤紀錄</small> : latest ? <>
          <div><WorkIcon name="clock" /><span>上班時間</span><strong>{formatTaipei(latest.clockInAt, 'HH:mm')}</strong></div>
          {latest.clockOutAt && <div><WorkIcon name="clockOut" /><span>下班時間</span><strong>{formatTaipei(latest.clockOutAt, 'HH:mm')}</strong></div>}
          {openShift && <div><WorkIcon name="pin" /><span>上班地址</span><strong>{clockInAddressLabel(openShift, isLoadingAddress, addressError)}</strong></div>}
        </> : <small>今日尚無打卡紀錄</small>}
      </section>
    </LiffFrame>
  )
}
