import { useRef, useState } from 'react'
import type { AppUser } from '@/domain/types'
import { sitePurgeImpactLines, type SitePurgePreview } from '@/domain/sitePurgePreview'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { toUserMessage } from '@/lib/errors'

export function SitePurgePanel({ actor, siteId, onDeleted }: {
  actor: AppUser
  siteId: string
  onDeleted: (message: string) => void
}) {
  const busy = useRef(false)
  const [loading, setLoading] = useState(false)
  const [preview, setPreview] = useState<SitePurgePreview | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  async function load() {
    if (busy.current) return
    busy.current = true
    setLoading(true)
    setError('')
    setPreview(null)
    setName('')
    try {
      setPreview(await runOnlineOperation(guard => supabaseRepos.getSitePurgePreview(actor, siteId, guard)))
    } catch (e) {
      setError(toUserMessage(e, '無法取得刪除預覽'))
    } finally {
      busy.current = false
      setLoading(false)
    }
  }
  async function remove() {
    if (busy.current || !preview || name !== preview.site_name) return
    busy.current = true
    setLoading(true)
    setError('')
    try {
      await runOnlineOperation(async guard => {
        const result = await supabaseRepos.deleteSitePermanently(actor, siteId, name, preview, guard)
        if (!result.storagePending) {
          onDeleted('工地及專屬資料已永久刪除。')
          return
        }
        try {
          const confirmed = await supabaseRepos.confirmSiteMediaCleanup(siteId, guard)
          if (confirmed !== result.storagePending) throw new Error('附件數量未確認')
          onDeleted('工地及專屬附件已永久刪除。')
        } catch {
          onDeleted('工地資料已刪除，附件可能尚未全部清除。請至工地列表的「待清除附件」人工確認，不會自動補送。')
        }
      })
    } catch (e) {
      setError(toUserMessage(e, '刪除結果未確認，請重新整理並人工核對'))
      setPreview(null)
      setName('')
    } finally {
      busy.current = false
      setLoading(false)
    }
  }
  return (
    <div className="stack">
      {!preview ? <button type="button" className="btn btn-danger" disabled={loading} onClick={() => void load()}>
        {loading ? '取得預覽中…' : '永久刪除整個案件'}
      </button> : <>
        <strong>永久刪除「{preview.site_name}」</strong>
        <p>{preview.limited_scope ? '此授權只允許刪除沒有任何關聯資料的工地。' : '專屬資料永久清除，共用資料保留。'}此操作無法復原。</p>
        <p>以下為各關聯路徑的筆數，可能重複計入，不可加總。</p>
        {sitePurgeImpactLines(preview).map(row => <div className="row between" key={row.key}>
          <span>{row.label}</span><strong>{row.count} 筆</strong>
        </div>)}
        <p>附件 {preview.known_attachment_inventory.known_distinct_paths} 個，其中候選清除 {preview.known_attachment_inventory.eligible_paths} 個、共用或衝突 {preview.known_attachment_inventory.shared_or_conflicting} 個、待核對 {preview.known_attachment_inventory.manual_review_paths} 個、目錄缺失 {preview.known_attachment_inventory.catalog_missing} 個。</p>
        <p>共用出勤 {preview.attendance_salary_inventory.shared_attendance} 筆、共用或未解析薪資單 {preview.shared_or_unresolved_salary_statements} 份、關聯薪資單 {preview.salary_statements_referencing_site_entries} 份、跨工地帳務關聯 {preview.cross_site_finance_links} 筆、工地通知／待辦 {preview.exact_site_href_notices} 筆、LINE 草稿 {preview.known_site_line_drafts} 筆。</p>
        <p>預覽不是成功保證；資料或權限變更、無法確認的共用關聯及附件異常均可能阻止刪除。實體附件在資料庫提交後確認清除。</p>
        <div className="field">
          <label htmlFor="purge-site-name">再次輸入完整工地名稱以確認</label>
          <input id="purge-site-name" value={name} onChange={e => setName(e.target.value)} disabled={loading} autoComplete="off" />
        </div>
        <button type="button" className="btn btn-danger btn-block" disabled={loading || name !== preview.site_name} onClick={() => void remove()}>
          {loading ? '刪除處理中…' : '確認永久刪除'}
        </button>
        <button type="button" className="btn btn-ghost" disabled={loading} onClick={() => {setPreview(null); setName('')}}>取消</button>
      </>}
      {error ? <p role="alert">{error}</p> : null}
    </div>
  )
}
