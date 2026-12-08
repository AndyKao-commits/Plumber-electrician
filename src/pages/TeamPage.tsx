import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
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
  const day = taipeiDateString()
  const locationQuery = useQuery({
    queryKey: ['attendance-timeline', selectedUserId, day, 'team'],
    enabled: canManageLocations && Boolean(selectedUserId),
    queryFn: () => supabaseRepos.listLocationCheckins({ userId: selectedUserId, day }),
  })

  return (
    <div className="stack fade-up">
      <section className="panel stack">
        <strong>今日團隊</strong>
        <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
          今日出勤與最後位置。LINE 綁定請到「個人中心」。
        </p>
      </section>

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
            {canManageLocations ? (
              <>
                <button type="button" className="btn btn-ghost" onClick={() => setSelectedUserId(selectedUserId === member.userId ? '' : member.userId)}>
                  {selectedUserId === member.userId ? '收起地點紀錄' : '管理今日地點紀錄'}
                </button>
                {selectedUserId === member.userId ? (
                  <div className="stack">
                    {locationQuery.isLoading ? <p className="muted">載入中…</p> : null}
                    {locationQuery.error ? <p role="alert" className="error">無法載入地點紀錄，請重新整理。</p> : null}
                    {!locationQuery.isLoading && !locationQuery.error && !locationQuery.data?.length ? <p className="muted">尚無地點紀錄</p> : null}
                    {locationQuery.data?.map(location => (
                      <div key={location.id} className="stack">
                        <span>{formatTaipei(location.recordedAt, 'HH:mm')}　{locationPlaceLabel(location)}</span>
                        <LocationDeleteButton locationId={location.id} />
                      </div>
                    ))}
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        ))}
      </section>
    </div>
  )
}
