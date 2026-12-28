import { useMemo } from 'react'
import { attendanceStateLabel, clockInAddressLabel, clockResultMessage } from '@/domain/attendanceDisplay'
import { useAttendanceAction } from '@/hooks/useAttendanceAction'
import { LiffFrame } from '@/components/LiffFrame'
import { WorkIcon } from '@/components/WorkIcon'
import { selectOpenSites } from '@/domain/siteStatus'
import { useAttendance } from '@/hooks/useAttendance'
import { useSites } from '@/hooks/useSites'
import { useUser } from '@/hooks/useUser'
import { formatTaipei } from '@/lib/time'

export function LiffAttendancePage() {
  const { user } = useUser()
  const { sites } = useSites()
  const openSites = useMemo(() => selectOpenSites(sites), [sites])
  const {
    openShift,
    isLoading, isRefreshing, isLoadingAddress, addressError, refreshStatus,
    error: attendanceError,
    clockIn,
    clockOut,
    assignSite,
    isClockingIn,
    isClockingOut,
    isAssigningSite,
  } = useAttendance(user?.id)
  const action = useAttendanceAction()
  const loading = isLoading || isRefreshing
  const busy = action.running || isClockingIn || isClockingOut || isAssigningSite || loading || Boolean(attendanceError)
  const stateLabel = attendanceStateLabel({ loading, error: attendanceError, openShift })

  const siteName = openShift?.siteId
    ? sites.find((s) => s.id === openShift.siteId)?.name ?? '未知工地'
    : null

  return (
    <LiffFrame title="出勤打卡" liffEntry="attendance" feature="attendance">
      <section className="panel stack liff-clock-card">
        <div className="liff-clock-state"><span className="liff-state-icon"><WorkIcon name="team" /></span><div><small>今日出勤</small><strong>{stateLabel}</strong></div></div>
        <div className="stack" role="group" aria-label="上班與下班打卡">
          <button type="button" className="clock-btn in liff-large-action" disabled={busy || Boolean(openShift)} onClick={()=>{if(!busy) void action.run(async()=>clockResultMessage('上班',await clockIn()))}}><WorkIcon name="clockIn" />{isClockingIn?'上班中…':'一鍵上班'}</button>
          <button type="button" className="clock-btn out liff-large-action" disabled={busy || !openShift} onClick={()=>{if(!busy) void action.run(async()=>clockResultMessage('下班',await clockOut()))}}><WorkIcon name="clockOut" />{isClockingOut?'下班中…':'下班打卡'}</button>
        </div>
        <div className="liff-clock-info">
          <div><WorkIcon name="clock" /><span><strong>{openShift?'上班時間':'現在時間'}</strong><small>{formatTaipei(openShift?.clockInAt || new Date(), 'M 月 d 日 HH:mm')}</small></span></div>
          <div><WorkIcon name="pin" /><span><strong>{openShift?'打卡地址（GPS）':'打卡位置（GPS）'}</strong><small>{loading || attendanceError ? '尚未確認出勤狀態' : openShift ? clockInAddressLabel(openShift,isLoadingAddress,addressError) : '打卡時自動取得地址'}</small></span></div>
          {openShift && <div><WorkIcon name="site" /><span><strong>目前工地</strong><small>{siteName ?? '尚未指定'}</small></span></div>}
        </div>
        {action.message && <p className="liff-success-note" role="status">{action.message}</p>}
        {action.error && <p className="liff-error-note" role="alert">{action.error}</p>}
        {attendanceError && <div className="attendance-feedback is-error" role="alert"><span>{attendanceError.message}</span><button type="button" className="btn btn-ghost" disabled={loading || action.running} onClick={()=>void refreshStatus()}>重新讀取</button></div>}
      </section>
      {openShift && !loading && !attendanceError && <section className="panel stack"><strong className="refined-heading"><WorkIcon name="site" />{openShift.siteId?'切換工地':'指定工地'}</strong>
        {openSites.length===0?<p className="muted">目前沒有進行中的工地。</p>:openSites.map(site=><button key={site.id} type="button" className="liff-site-row" disabled={busy || openShift.siteId===site.id} onClick={()=>{if(!busy) void action.run(async()=>{await assignSite({siteId:site.id});return '已指定工地'})}}><WorkIcon name="site" /><strong>{site.name}</strong>{openShift.siteId===site.id?<span className="badge ok">目前</span>:<WorkIcon name="chevron" />}</button>)}
      </section>}
    </LiffFrame>
  )
}
