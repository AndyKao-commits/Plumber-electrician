import { Link } from 'react-router-dom'
import { useUser } from '@/hooks/useUser'
import { useSites } from '@/hooks/useSites'
import { OFFLINE_OP_LABELS } from '@/domain/offlineOps'
import { useOfflineQueue } from '@/hooks/useOfflineQueue'
import { formatTaipei } from '@/lib/time'

const STATUS_LABEL: Record<string, string> = {
  pending: '待同步',
  syncing: '同步中',
  synced: '已同步',
  failed: '失敗',
  conflict: '衝突',
  correction_submitted: '已提出更正申請（待審核）',
}

export function OfflineQueuePage() {
  const { user } = useUser()
  const { sites } = useSites()
  const { online, items: allItems, flushing, flush } =
    useOfflineQueue()
  const items = allItems.filter(item => user && item.payload.userId === user.id && item.payload.organizationId === user.organizationId)
  const pendingCount = items.filter(item => item.status === 'pending' || item.status === 'failed').length

  return (
    <div className="stack fade-up">
      <section className="panel stack">
        <strong>離線佇列</strong>
        <div className="row between">
          <span className={`badge ${online ? 'ok' : ''}`}>
            {online ? '已連線' : '離線'}
          </span>
          <span className="muted">待同步 {pendingCount} 筆</span>
        </div>
        <button
          type="button"
          className="btn btn-steel btn-block"
          disabled={!online || flushing || pendingCount === 0}
          onClick={() => void flush()}
        >
          {flushing ? '同步中…' : '立即同步'}
        </button>
      </section>

      <section className="panel stack">
        <strong>佇列內容</strong>
        {items.length === 0 ? (
          <div className="empty">目前沒有離線草稿</div>
        ) : (
          items
            .slice()
            .reverse()
            .map((item) => (
              <div key={item.clientOperationId} className="site-link">
                <div className="row between">
                  <span
                    className={`badge ${item.status === 'synced' ? 'ok' : ''}`}
                  >
                    {item.operationType.startsWith('attendance_') && item.status === 'conflict' ? '待人工確認' : STATUS_LABEL[item.status] ?? item.status}
                  </span>
                  <span className="muted">
                    {formatTaipei(item.createdAt, 'MM/dd HH:mm')}
                  </span>
                </div>
                <p style={{ marginTop: 8 }}>
                  {OFFLINE_OP_LABELS[item.operationType] ?? item.operationType}
                </p>
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  id {item.clientOperationId.slice(0, 8)}… · 嘗試{' '}
                  {item.attempts} 次
                </p>
                {item.operationType.startsWith('attendance_') ? (
                  <div className="stack">
                    <p>原始時間：{(() => {
                      const time = item.payload.clockInAt ?? item.payload.clockOutAt ?? item.payload.recordedAt
                      return typeof time === 'string' && Number.isFinite(Date.parse(time)) ? formatTaipei(time, 'yyyy/MM/dd HH:mm:ss') : '缺少有效時間'
                    })()}</p>
                    <p>班次：{typeof item.payload.attendanceId === 'string' ? (item.payload.attendanceId.startsWith('pending-') ? '尚未正式登錄的班次' : item.payload.attendanceId) : '新班次'}</p>
                    {typeof item.payload.siteId === 'string' ? <p>工地：{sites.find(site => site.id === item.payload.siteId)?.name ?? '無法確認工地'}</p> : null}
                    {item.status === 'correction_submitted' ? <Link className="btn btn-secondary" to="/attendance">查看補打卡紀錄</Link> : null}
                    {item.status !== 'synced' && item.status !== 'correction_submitted' && item.status !== 'syncing' ? <Link className="btn btn-secondary" to={'/attendance?offlineDraft=' + encodeURIComponent(item.clientOperationId)}>檢視並申請更正</Link> : null}
                  </div>
                ) : null}
                {item.lastError ? (
                  <p style={{ color: 'var(--danger)', margin: '6px 0 0' }}>
                    {item.lastError}
                  </p>
                ) : null}
              </div>
            ))
        )}
      </section>
    </div>
  )
}
