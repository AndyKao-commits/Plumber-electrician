import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { isBossLike } from '@/domain/roleGroups'
import { useUser } from '@/hooks/useUser'
import { toUserMessage } from '@/lib/errors'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { requireUuid } from '@/lib/ids'
import { supabase } from '@/lib/supabase'

type Kind = 'entry' | 'payment' | 'statement' | 'correction' | 'setting'
const labels: Record<Kind, string> = { entry: '薪資項目', payment: '付款紀錄', statement: '薪資單', correction: '更正紀錄', setting: '薪資設定' }

export function SalaryDeleteButton({ kind, recordId, disabled = false }: { kind: Kind; recordId: string; disabled?: boolean }) {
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
        const { data, error: previewError } = await sb.rpc('get_salary_delete_preview', { p_kind: kind, p_id: id })
        if (previewError) throw new Error(toUserMessage(previewError, '無法預覽刪除'))
        const p = data as Record<string, unknown> | null
        if (!p || p.kind !== kind || p.id !== id || typeof p.name !== 'string' || typeof p.description !== 'string' ||
          typeof p.revision !== 'string' || !/^[a-f0-9]{32}$/.test(p.revision) ||
          !['correctionCount','statementCount'].every(k => typeof p[k] === 'number' && Number.isSafeInteger(p[k]) && Number(p[k]) >= 0))
          throw new Error('刪除範圍未確認')
        const amount = typeof p.amount === 'number' ? ' · NT$' + p.amount.toLocaleString() : ''
        const effects = kind === 'entry' ? '相關更正紀錄 ' + p.correctionCount + ' 筆一併刪除。出勤及付款保留。' :
          kind === 'payment' ? '僅刪除付款紀錄，不會實際退款或變更薪資明細。' :
          kind === 'statement' ? '僅刪除這份薪資單，薪資明細與付款保留。' :
          kind === 'setting' ? '僅刪除指定生效日的設定，已建立的薪資及付款保留。剩餘最新設定將生效；若無剩餘設定，停止自動日薪。' :
          '僅刪除更正紀錄，不會還原目前薪資金額。'
        const snapshots = Number(p.statementCount) > 0 ? '\n既有薪資單 ' + p.statementCount + ' 份保留，若需移除請另行刪除。' : ''
        if (!window.confirm('永久刪除' + labels[kind] + '？\n' + p.name + ' · ' + p.description + amount + '\n' + effects + snapshots + '\n此操作無法復原。')) return
        assertConnected()
        const result = await sb.rpc('delete_salary_confirmed', { p_kind: kind, p_id: id, p_preview: p })
        if (result.error) throw new Error(toUserMessage(result.error, '無法刪除薪資資料'))
        if (result.data?.id !== id || result.data?.kind !== kind) throw new Error('刪除結果未確認')
      })
    } catch (e) {
      setError(toUserMessage(e, '刪除未確認，請重新整理後核對'))
    } finally {
      void qc.invalidateQueries({ queryKey: ['salary'] })
      if (kind === 'setting') void qc.invalidateQueries({ queryKey: ['user'] })
      lock.current = false
      setBusy(false)
    }
  }
  return <div className="stack">
    <button type="button" className="btn btn-danger" disabled={busy || disabled} onClick={() => void remove()}>
      {busy ? '處理中…' : '刪除' + labels[kind]}
    </button>
    {error ? <p role="alert" style={{ color: 'var(--danger)', margin: 0 }}>{error}</p> : null}
  </div>
}
