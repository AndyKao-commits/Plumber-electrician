import { useRef, useState } from 'react'
import type { AppUser } from '@/domain/types'
import type { SitePurgeCleanup } from '@/domain/sitePurgePreview'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { toUserMessage } from '@/lib/errors'

export function PendingSiteCleanupPanel({ actor }: { actor: AppUser }) {
  const busy = useRef(false)
  const [loading, setLoading] = useState(false)
  const [rows, setRows] = useState<SitePurgeCleanup[] | null>(null)
  const [message, setMessage] = useState('')
  async function load() {
    if (busy.current) return
    busy.current = true
    setLoading(true)
    setMessage('')
    try {
      setRows(await runOnlineOperation(guard => supabaseRepos.listPendingSitePurgeCleanups(actor, guard)))
    } catch (e) {
      setRows(null)
      setMessage(toUserMessage(e, '無法取得待清除附件'))
    } finally {
      busy.current = false
      setLoading(false)
    }
  }
  async function clean(row: SitePurgeCleanup) {
    if (busy.current || !window.confirm('確認清除「' + row.site_name + '」剩餘專屬附件？此操作無法復原。')) return
    busy.current = true
    setLoading(true)
    setMessage('')
    try {
      const count = await runOnlineOperation(guard => supabaseRepos.confirmSiteMediaCleanup(row.site_id, guard))
      setRows(old => old?.filter(x => x.site_id !== row.site_id) ?? null)
      setMessage('已確認清除 ' + count + ' 個附件。')
    } catch (e) {
      setMessage(toUserMessage(e, '附件清除未確認，請人工核對'))
      setRows(null)
    } finally {
      busy.current = false
      setLoading(false)
    }
  }
  return <section className="panel stack">
    <strong>待清除附件</strong>
    <p>查詢已刪除工地但尚未確認清除的附件。僅在你主動確認後執行。</p>
    <button type="button" className="btn btn-ghost" disabled={loading} onClick={() => void load()}>{loading ? '處理中…' : '查詢待清除附件'}</button>
    {rows?.length === 0 ? <p>沒有待清除附件。</p> : null}
    {rows?.map(row => <div className="stack" key={row.site_id}>
      <strong>{row.site_name}</strong>
      <p>待清除 {row.pending_count} 個附件</p>
      <button type="button" className="btn btn-danger" disabled={loading} onClick={() => void clean(row)}>確認清除附件</button>
    </div>)}
    {message ? <p role="status">{message}</p> : null}
  </section>
}
