import { useState } from 'react'
import { Link } from 'react-router-dom'
import { WorkIcon } from '@/components/WorkIcon'
import { RefinedTitle, PlatformBanner, SectionHeading } from '@/components/RefinedPage'
import { useQuery } from '@tanstack/react-query'
import { AUDIT_ACTION_LABELS, type AuditAction } from '@/domain/auditLog'
import { isBossLike } from '@/domain/roleGroups'
import { isFormalMode } from '@/lib/dataMode'
import { localDb } from '@/lib/localDb'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { useUser } from '@/hooks/useUser'
import { formatTaipei } from '@/lib/time'

export function AuditPage() {
  const { user } = useUser()
  const formal = isFormalMode()
  const { data: logs = [], isLoading, error } = useQuery({
    queryKey: ['audit-logs'],
    enabled: isBossLike(user),
    queryFn: async () =>
      formal
        ? supabaseRepos.listAuditLogs()
        : localDb.listAuditLogs(80),
  })

  const [days,setDays] = useState('7')
  const [action,setAction] = useState('all')
  const filtered = logs.filter(l=>(days==='all'||Date.now()-new Date(l.createdAt).getTime()<=Number(days)*86400000)&&(action==='all'||l.action===action))
  if (!isBossLike(user)) {
    return (
      <div className="stack fade-up workspace-detail">
        <section className="panel">
          <p className="muted" style={{ margin: 0 }}>
            僅老闆可查看操作紀錄。
          </p>
        </section>
      </div>
    )
  }

  return <div className="stack fade-up workspace-detail mock-workspace mock-audit">
    <PlatformBanner /><RefinedTitle title="操作紀錄" /><section className="panel stack">
      <div className="grid-2"><div className="field"><label>日期範圍</label><select aria-label="日期範圍" value={days} onChange={e=>setDays(e.target.value)}><option value="7">最近 7 天</option><option value="30">最近 30 天</option><option value="all">全部</option></select></div><div className="field"><label>事件類型</label><select aria-label="事件類型" value={action} onChange={e=>setAction(e.target.value)}><option value="all">全部事件</option>{Array.from(new Set(logs.map(l=>l.action))).map(a=><option key={a} value={a}>{AUDIT_ACTION_LABELS[a as AuditAction]||a}</option>)}</select></div></div>
    </section><section className="panel mock-audit-list">{isLoading?<div className="empty">載入中…</div>:error?<div role="alert">操作紀錄載入失敗</div>:filtered.length===0?<div className="empty">尚無紀錄</div>:filtered.map(log=><div className="mock-audit-row" key={log.id}>
      <small>{formatTaipei(log.createdAt,'MM/dd HH:mm')}</small><WorkIcon name={log.targetType.includes("announcement")?"megaphone":log.targetType.includes("profile")?"person":"settings"} /><div><strong>{log.actorName}</strong><small>{AUDIT_ACTION_LABELS[log.action as AuditAction]||log.action} · {log.targetType}/{log.targetId.slice(0,8)}</small></div><span className={`badge ${log.result==='ok'?'ok':'danger'}`}>{log.result==='ok'?'成功':'失敗'}</span>
    </div>)}</section>
    <section className="panel stack"><SectionHeading icon="shield">帳號與安全</SectionHeading><Link className="mock-more-item refined-security-link" to="/profile"><WorkIcon name="person" /> 個人帳號 <WorkIcon name="chevron" /></Link></section>
  </div>
}
