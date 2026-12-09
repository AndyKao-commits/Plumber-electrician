import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { isBossLike } from '@/domain/roleGroups'
import { useUser } from '@/hooks/useUser'
import { toUserMessage } from '@/lib/errors'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { requireUuid } from '@/lib/ids'
import { supabase } from '@/lib/supabase'
import { supabaseRepos } from '@/lib/supabaseRepos'

type Kind = 'expense' | 'receipt' | 'advance'
const labels: Record<Kind, string> = { expense: '支出', receipt: '收款', advance: '代墊' }

export function FieldFinanceDeleteButton({ kind, recordId, disabled = false }: { kind: Kind; recordId: string; disabled?: boolean }) {
  const { user, isFormalMode } = useUser()
  const qc = useQueryClient()
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!isFormalMode || !isBossLike(user)) return null

  async function remove() {
    if (!supabase || disabled || lock.current) return
    const sb = supabase
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await runOnlineOperation(async assertConnected => {
        const id = requireUuid(recordId, labels[kind])
        assertConnected()
        const previewResult = await sb.rpc('get_field_finance_delete_preview', { p_kind: kind, p_id: id })
        if (previewResult.error) throw new Error(toUserMessage(previewResult.error, '無法確認收支刪除範圍'))
        const p = previewResult.data as Record<string, unknown> | null
        if (!p || p.id !== id || p.kind !== kind || typeof p.description !== 'string' ||
          typeof p.amount !== 'number' || !Number.isFinite(p.amount) ||
          typeof p.revision !== 'string' || !/^[a-f0-9]{32}$/.test(p.revision) ||
          !['expenseIds', 'advanceIds', 'receiptIds', 'paymentIds'].every(k => Array.isArray(p[k])) ||
          !['attachmentCount', 'sharedAttachmentCount', 'allocationCount', 'refundCount'].every(k => typeof p[k] === 'number' && Number.isSafeInteger(p[k]) && Number(p[k]) >= 0))
          throw new Error('刪除範圍未確認，請重新整理')
        const e = p.expenseIds as string[]
        const a = p.advanceIds as string[]
        const r = p.receiptIds as string[]
        const payments = p.paymentIds as string[]
        if (![...e, ...a, ...r, ...payments].every(value => typeof value === 'string' && requireUuid(value, '帳務') === value) ||
            !({ expense: e, advance: a, receipt: r }[kind]).includes(id)) throw new Error('刪除關聯未確認')
        const paymentImpact = payments.length > 0 ? '\n正式付款 ' + payments.length + ' 筆、請款分配 ' + p.allocationCount + ' 筆、退款紀錄 ' + p.refundCount + ' 筆將一併永久刪除。原報價、請款單及其他付款保留。' : ''
        assertConnected()
        if (!window.confirm('永久刪除' + labels[kind] + '「' + p.description + '」NT$' + p.amount.toLocaleString() +
          '？\n支出 ' + e.length + ' 筆、收款 ' + r.length + ' 筆、代墊 ' + a.length + ' 筆。' + paymentImpact + '\n專屬附件 ' + p.attachmentCount +
          ' 個將清除；共用附件 ' + p.sharedAttachmentCount + ' 個保留。\n此操作不執行實際退款，且無法復原。')) return
        assertConnected()
        const result = await sb.rpc('delete_field_finance_confirmed', { p_kind: kind, p_id: id, p_preview: p })
        if (result.error) throw new Error(toUserMessage(result.error, '無法刪除收支紀錄'))
        const deleted = result.data as Record<string, unknown> | null
        if (!deleted || deleted.id !== id || deleted.kind !== kind || typeof deleted.storage_pending !== 'number' ||
          !Number.isSafeInteger(deleted.storage_pending) || deleted.storage_pending < 0) throw new Error('刪除結果未確認，請重新整理')
        if (deleted.storage_pending > 0) {
          try {
            await supabaseRepos.confirmSiteMediaCleanup(id, assertConnected)
          } catch {
            window.alert('帳務已刪除，但附件尚未確認清除。請至工地頁的待清除附件清單手動處理。')
          }
        }
      })
    } catch (e) {
      setError(toUserMessage(e, '刪除未確認，請重新整理核對'))
    } finally {
      for (const key of ['field-finance', 'sites', 'photos', 'payments', 'quotes', 'site-purge-cleanup']) {
        void qc.invalidateQueries({ queryKey: [key] })
      }
      lock.current = false
      setBusy(false)
    }
  }

  return <div className="stack">
    <button type="button" className="btn btn-danger" disabled={busy || disabled} onClick={() => void remove()}>
      {busy ? '處理中…' : '永久刪除' + labels[kind]}
    </button>
    {error ? <p role="alert" style={{ color: 'var(--danger)', margin: 0 }}>{error} <Link to="/sites">查看附件清除狀態</Link></p> : null}
  </div>
}
