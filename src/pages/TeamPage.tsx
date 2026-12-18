import { localDb } from '@/lib/localDb'
import { WorkIcon } from '@/components/WorkIcon'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AttendanceDeleteButton } from '@/components/AttendanceDeleteButton'
import { LocationDeleteButton } from '@/components/LocationDeleteButton'
import { locationPlaceLabel } from '@/domain/attendanceTimeline'
import { isBossLike } from '@/domain/roleGroups'
import { useUser } from '@/hooks/useUser'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { formatTaipei, taipeiDateString } from '@/lib/time'
import { useTeam } from '@/hooks/useTeam'

export function TeamPage() {
  const { members, isLoading, error } = useTeam()
  const { user, isFormalMode } = useUser()
  const canManageLocations = isFormalMode && isBossLike(user)
  const [selectedUserId, setSelectedUserId] = useState('')
  const [day, setDay] = useState(taipeiDateString)
  const directory = useQuery({
    queryKey: ['user','directory','attendance-management',user?.organizationId],
    enabled: Boolean(isBossLike(user) && user),
    queryFn: () => user ? isFormalMode ? supabaseRepos.listOrgProfiles(user) : Promise.resolve(localDb.getUsers().filter(u=>u.organizationId===user.organizationId)) : Promise.resolve([]),
  })
  const locationQuery = useQuery({
    queryKey: ['attendance-timeline', selectedUserId, day, 'team'],
    enabled: canManageLocations && Boolean(selectedUserId && day),
    queryFn: () => supabaseRepos.listLocationCheckins({ userId: selectedUserId, day }),
  })
  const attendanceQuery = useQuery({
    queryKey: ['attendance','management',selectedUserId,day],
    enabled: Boolean(canManageLocations && user && selectedUserId && day),
    queryFn: async () => {
      if (!user) return []
      const records = await supabaseRepos.listAttendanceForMonth(user, {
        userId: selectedUserId, year: Number(day.slice(0,4)), month: Number(day.slice(5,7)),
      })
      return records.filter(record => taipeiDateString(record.clockInAt) === day)
    },
  })

  const absent = (directory.data ?? []).filter(u=>u.accountStatus!=='disabled'&&!members.some(m=>m.userId===u.id))
  const count = members.length + absent.length
  return (
    <div className="stack fade-up workspace-detail mock-workspace mock-team">
      <section className="panel mock-team-head"><div><small><WorkIcon name="team" /> 今日出勤</small><strong>{isLoading||error?'—':members.filter(m=>m.clockedIn).length}{directory.isSuccess ? ` / ${count}` : ''} 人</strong></div><span><WorkIcon name="calendar" /> {formatTaipei(new Date(),'yyyy 年 M 月 d 日')}</span></section>

      <section className="panel mock-team-list">
        {isLoading ? <div className="empty">載入中…</div> : null}
        {error ? (
          <div className="empty" style={{ color: 'var(--danger)' }}>
            {(error as Error).message}
          </div>
        ) : null}
        {!isLoading && !error && members.length === 0 && absent.length===0 ? (
          <div className="empty">今天尚無出勤成員</div>
        ) : null}
        {members.map((member) => (
          <div key={member.userId} className="mock-team-row"><div className="mock-team-person"><WorkIcon name="person" /><strong>{member.name}</strong>

              <span className={`badge ${member.clockedIn ? 'ok' : 'steel'}`}>
                {member.clockedIn ? '上班中' : '已下班'}
              </span>
            </div>
            <div className="mock-team-info">{member.clockedIn ? (
              <>
                <p style={{ margin: 0 }}>
                  最後地點：{member.lastLocation?.trim() || '尚未紀錄'}
                </p>
                <p className="muted" style={{ margin: 0 }}>
                  {member.lastLocationAt
                    ? `最後紀錄：${new Date(member.lastLocationAt).toLocaleTimeString(
                        'zh-TW',
                        { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit' },
                      )}`
                    : member.clockInAt
                      ? `上班時間：${new Date(member.clockInAt).toLocaleTimeString(
                          'zh-TW',
                          {
                            timeZone: 'Asia/Taipei',
                            hour: '2-digit',
                            minute: '2-digit',
                          },
                        )}`
                      : '尚未紀錄'}
                </p>
              </>
            ) : (
              <>
                <p style={{ margin: 0 }}>
                  最後地點：{member.lastLocation?.trim() || '尚未紀錄'}
                </p>
                <p className="muted" style={{ margin: 0 }}>
                  {member.clockOutAt
                    ? `下班時間：${new Date(member.clockOutAt).toLocaleTimeString(
                        'zh-TW',
                        { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit' },
                      )}`
                    : '已下班'}
                </p>
              </>
            )}
            </div>{canManageLocations ? <button type="button" className="btn btn-ghost" onClick={() => {
              setSelectedUserId(member.userId)
              setDay(taipeiDateString())
              document.getElementById('team-attendance-management')?.scrollIntoView({ block: 'start' })
            }} aria-label={`管理 ${member.name} 出勤與地點`}><WorkIcon name="chevron" /></button> : null}
          </div>
        ))}
        {absent.map(u=><div className="mock-team-row" key={u.id}><div className="mock-team-person"><WorkIcon name="person" /><strong>{u.name}</strong><span className="badge steel">未打卡</span></div><div className="mock-team-info"><p className="muted">今天尚無出勤紀錄</p></div>{canManageLocations&&<button type="button" className="btn btn-ghost" aria-label={`管理 ${u.name} 出勤與地點`} onClick={()=>{setSelectedUserId(u.id);setDay(taipeiDateString());document.getElementById('team-attendance-management')?.scrollIntoView({block:'start'})}}><WorkIcon name="chevron" /></button>}</div>)}
      </section>
      {canManageLocations && <button type="button" className="btn btn-steel" onClick={()=>document.getElementById('team-attendance-management')?.scrollIntoView({behavior:'smooth'})}><WorkIcon name="team" /> 管理出勤與地點</button>}
      {canManageLocations ? <section id="team-attendance-management" className="panel stack">
        <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="clock" /></span><span>管理出勤與地點</span></strong>
        <div className="field">
          <label htmlFor="team-history-member">人員</label>
          <select id="team-history-member" value={selectedUserId} onChange={e => setSelectedUserId(e.target.value)}>
            <option value="">選擇人員</option>
            {(directory.data ?? []).map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="team-history-date">日期</label>
          <input id="team-history-date" type="date" value={day} onChange={e => setDay(e.target.value)} max={taipeiDateString()} />
        </div>
        {directory.error ? <p role="alert">無法載入人員，請重新整理。</p> : null}
        {selectedUserId && day ? <>
          <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="clock" /></span><span>班次</span></strong>
          {attendanceQuery.isLoading ? <p className="muted">載入中…</p> : attendanceQuery.error ? <p role="alert">無法載入出勤，請重新整理。</p> :
            attendanceQuery.data?.length ? attendanceQuery.data.map(record => <div key={record.id} className="site-link stack">
              <span>{formatTaipei(record.clockInAt, 'HH:mm')} → {record.clockOutAt ? formatTaipei(record.clockOutAt, 'HH:mm') : '上班中'}</span>
              <AttendanceDeleteButton attendanceId={record.id} />
            </div>) : <p className="muted">當日無出勤紀錄</p>}
          <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="pin" /></span><span>地點足跡</span></strong>
          {locationQuery.isLoading ? <p className="muted">載入中…</p> : locationQuery.error ? <p role="alert">無法載入地點，請重新整理。</p> :
            locationQuery.data?.length ? locationQuery.data.map(location => <div key={location.id} className="site-link stack">
              <span>{formatTaipei(location.recordedAt, 'HH:mm')}　{locationPlaceLabel(location)}</span>
              <LocationDeleteButton locationId={location.id} />
            </div>) : <p className="muted">當日無地點紀錄</p>}
        </> : null}
      </section> : null}

    </div>
  )
}
