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
    enabled: Boolean(canManageLocations && user),
    queryFn: () => user ? supabaseRepos.listOrgProfiles(user) : Promise.resolve([]),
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

  return (
    <div className="stack fade-up">
      <section className="panel stack">
        <strong>今日團隊</strong>
        <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
          今日出勤與最後位置。LINE 綁定請到「個人中心」。
        </p>
      </section>

      {canManageLocations ? <section id="team-attendance-management" className="panel stack">
        <strong>管理出勤與地點</strong>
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
          <strong>班次</strong>
          {attendanceQuery.isLoading ? <p className="muted">載入中…</p> : attendanceQuery.error ? <p role="alert">無法載入出勤，請重新整理。</p> :
            attendanceQuery.data?.length ? attendanceQuery.data.map(record => <div key={record.id} className="site-link stack">
              <span>{formatTaipei(record.clockInAt, 'HH:mm')} → {record.clockOutAt ? formatTaipei(record.clockOutAt, 'HH:mm') : '上班中'}</span>
              <AttendanceDeleteButton attendanceId={record.id} />
            </div>) : <p className="muted">當日無出勤紀錄</p>}
          <strong>地點足跡</strong>
          {locationQuery.isLoading ? <p className="muted">載入中…</p> : locationQuery.error ? <p role="alert">無法載入地點，請重新整理。</p> :
            locationQuery.data?.length ? locationQuery.data.map(location => <div key={location.id} className="site-link stack">
              <span>{formatTaipei(location.recordedAt, 'HH:mm')}　{locationPlaceLabel(location)}</span>
              <LocationDeleteButton locationId={location.id} />
            </div>) : <p className="muted">當日無地點紀錄</p>}
        </> : null}
      </section> : null}

      <section className="stack">
        {isLoading ? <div className="empty">載入中…</div> : null}
        {error ? (
          <div className="empty" style={{ color: 'var(--danger)' }}>
            {(error as Error).message}
          </div>
        ) : null}
        {!isLoading && !error && members.length === 0 ? (
          <div className="empty">今天尚無出勤成員</div>
        ) : null}
        {members.map((member) => (
          <div key={member.userId} className="site-link stack">
            <div className="row between">
              <h3 style={{ margin: 0 }}>{member.name}</h3>
              <span className={`badge ${member.clockedIn ? 'ok' : 'steel'}`}>
                {member.clockedIn ? '上班中' : '已下班'}
              </span>
            </div>
            {member.clockedIn ? (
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
            {canManageLocations ? <button type="button" className="btn btn-ghost" onClick={() => {
              setSelectedUserId(member.userId)
              setDay(taipeiDateString())
              document.getElementById('team-attendance-management')?.scrollIntoView({ block: 'start' })
            }}>管理出勤與地點</button> : null}
          </div>
        ))}
      </section>
    </div>
  )
}
