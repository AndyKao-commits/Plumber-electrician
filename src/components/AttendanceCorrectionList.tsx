import { useMemo, useState } from 'react'
import { AttendanceDeleteButton } from '@/components/AttendanceDeleteButton'
import { correctionMonth, correctionPersonName, correctionStatuses, filterCorrections, visibleCorrections } from '@/domain/attendanceCorrectionList'
import type { AttendanceCorrection, AttendanceCorrectionStatus } from '@/domain/types'
import { formatTaipei } from '@/lib/time'

const labels: Record<AttendanceCorrectionStatus, string> = { pending: '待核准', approved: '已核准', rejected: '已退回' }
const badgeClass: Record<AttendanceCorrectionStatus, string> = { pending: 'pending', approved: 'ok', rejected: 'danger' }

function range(start: string, end?: string | null) {
  return formatTaipei(start, 'MM/dd HH:mm') + ' → ' + (end ? formatTaipei(end, 'HH:mm') : '未填下班')
}

export function AttendanceCorrectionList({ records, userId, userName, isManager, isLoading, error }: {
  records: AttendanceCorrection[]
  userId?: string
  userName?: string
  isManager: boolean
  isLoading: boolean
  error: unknown
}) {
  const [status, setStatus] = useState<AttendanceCorrectionStatus>('pending')
  const [person, setPerson] = useState('')
  const [month, setMonth] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const visible = useMemo(() => visibleCorrections(records, userId, isManager), [records, userId, isManager])
  const people = useMemo(() => {
    const names = new Map<string, string>()
    for (const record of visible) names.set(record.userId, correctionPersonName(record, userId, userName))
    return [...names.entries()].sort((a, b) => a[1].localeCompare(b[1], 'zh-TW'))
  }, [visible, userId, userName])
  const months = useMemo(() => [...new Set(visible.map(correctionMonth))].sort().reverse(), [visible])
  const filtered = useMemo(() => filterCorrections(visible, status, person, month), [visible, status, person, month])

  return <section className="panel stack">
    <strong>{isManager ? '團隊補打卡紀錄' : '我的補打卡紀錄'}</strong>
    <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>管理員可自行核准補打卡；主管及師傅須由其他具核准權限的人員處理。</p>
    {isManager && <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>依最近 50 筆申請篩選。待核准操作保留於上方區塊。</p>}
    <div className="correction-list-tabs" role="group" aria-label="補打卡狀態">
      {correctionStatuses.map(item => <button key={item} type="button" className={'btn ' + (item === status ? 'btn-steel' : 'btn-ghost')} aria-pressed={item === status} onClick={() => { setStatus(item); setExpandedId(null) }}>
        {labels[item]}<span> {filterCorrections(visible, item, person, month).length} 筆</span>
      </button>)}
    </div>
    <div className="correction-list-filters">
      {isManager && <div className="field">
        <label htmlFor="correction-person">人員</label>
        <select id="correction-person" value={person} onChange={e => { setPerson(e.target.value); setExpandedId(null) }}>
          <option value="">全部人員</option>
          {people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </div>}
      <div className="field">
        <label htmlFor="correction-month">出勤月份</label>
        <select id="correction-month" value={month} onChange={e => { setMonth(e.target.value); setExpandedId(null) }}>
          <option value="">全部月份</option>
          {months.map(value => <option key={value} value={value}>{value.slice(0, 4)} 年 {Number(value.slice(5))} 月</option>)}
        </select>
      </div>
    </div>
    {isLoading ? <p role="status" className="muted">載入中…</p> : error ? <p role="alert" className="error">無法載入補打卡紀錄，請重新整理。</p> : filtered.length === 0 ? <div className="empty">目前沒有符合條件的{labels[status]}紀錄</div> : filtered.map(record => {
      const expanded = expandedId === record.id
      const effective = record.status === 'approved' && record.effectiveClockInAt ? range(record.effectiveClockInAt, record.effectiveClockOutAt) : null
      const proposed = range(record.proposedClockInAt, record.proposedClockOutAt)
      return <article key={record.id} className="correction-list-item">
        <button type="button" className="correction-list-summary" aria-expanded={expanded} aria-controls={'correction-detail-' + record.id} onClick={() => setExpandedId(expanded ? null : record.id)}>
          <div className="stack" style={{ gap: 4, minWidth: 0, textAlign: 'left' }}>
            <strong>{correctionPersonName(record, userId, userName)} · {formatTaipei(record.proposedClockInAt, 'yyyy/MM/dd')}</strong>
            <span>{effective ?? proposed}</span>
            {effective && effective !== proposed && <span className="muted">擬訂：{proposed}</span>}
            <span className="muted">原因：{record.reason}</span>
          </div>
          <span className={'badge ' + badgeClass[record.status]}>{labels[record.status]}</span>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, transform: expanded ? 'rotate(180deg)' : undefined }}><path d="m6 9 6 6 6-6"/></svg>
        </button>
        {expanded && <div id={'correction-detail-' + record.id} className="stack correction-list-detail">
          <p className="muted">申請時間：{formatTaipei(record.createdAt, 'yyyy/MM/dd HH:mm')}</p>
          {record.originalClockInAt && <p>原始打卡：{range(record.originalClockInAt, record.originalClockOutAt)}</p>}
          <p>擬訂工時：{proposed}</p>
          {effective && <p>有效工時：{effective}</p>}
          {record.reviewedAt && <p className="muted">審核時間：{formatTaipei(record.reviewedAt, 'yyyy/MM/dd HH:mm')}</p>}
          {record.status === 'rejected' && record.reviewNote && <p>退回原因：{record.reviewNote}</p>}
          <AttendanceDeleteButton attendanceId={record.id} correction />
        </div>}
      </article>
    })}
  </section>
}
