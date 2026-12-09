import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { isBossLike } from '@/domain/roleGroups'
import { useUser } from '@/hooks/useUser'
import { toUserMessage } from '@/lib/errors'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { requireUuid } from '@/lib/ids'
import { supabase } from '@/lib/supabase'
import { formatTaipei } from '@/lib/time'

export function AttendanceDeleteButton({ attendanceId, correction = false }: { attendanceId: string; correction?: boolean }) {
  const { user, isFormalMode } = useUser()
  const queryClient = useQueryClient()
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!isFormalMode || !isBossLike(user)) return null

  async function remove() {
    if (lock.current || !supabase) return
    const sb = supabase
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await runOnlineOperation(async assertConnected => {
        const id = requireUuid(attendanceId, correction ? '補打卡' : '出勤')
        assertConnected()
        const { data, error: previewError } = await sb.rpc(correction ? 'get_attendance_correction_delete_preview' : 'get_attendance_delete_preview', { p_id: id })
        if (previewError) throw new Error(toUserMessage(previewError, '無法預覽出勤刪除'))
        const p = data as Record<string, unknown> | null
        if (!p || p.id !== id || typeof p.name !== 'string' || typeof p.clockIn !== 'string' ||
          typeof p.revision !== 'string' || !/^[a-f0-9]{32}$/.test(p.revision) ||
          (!correction && !['locationCount','correctionCount','dailyWageCount'].every(k => typeof p[k] === 'number' && Number.isSafeInteger(p[k]) && Number(p[k]) >= 0)))
          throw new Error('刪除範圍未確認')
        if (!window.confirm(correction ? '確定永久刪除「' + p.name + '」' + formatTaipei(p.clockIn, 'yyyy/MM/dd HH:mm') + ' 的補打卡申請？\n已核准出勤及薪資不變更。此操作無法復原。' : '確定永久刪除「' + p.name + '」' + formatTaipei(p.clockIn, 'yyyy/MM/dd HH:mm') +
          ' 的班次？\n連帶刪除地點 ' + p.locationCount + ' 筆、補打卡 ' + p.correctionCount +
          ' 筆。\n當日薪資 ' + p.dailyWageCount + ' 筆保留，請另行核對。此操作無法復原。')) return
        assertConnected()
        const result = await sb.rpc(correction ? 'delete_attendance_correction_confirmed' : 'delete_attendance_confirmed', { p_id: id, p_preview: p })
        if (result.error) throw new Error(toUserMessage(result.error, '無法刪除出勤'))
        if (result.data?.id !== id) throw new Error('出勤刪除結果未確認')
      })
    } catch (e) {
      setError(toUserMessage(e, '出勤刪除未確認，請重新整理後核對'))
    } finally {
      for (const key of ['attendance','attendance-timeline','team','salary','notices']) {
        void queryClient.invalidateQueries({ queryKey: [key] })
      }
      lock.current = false
      setBusy(false)
    }
  }

  return <div className="stack">
    <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void remove()}>
      {busy ? '處理中…' : correction ? '刪除補打卡' : '刪除班次'}
    </button>
    {error ? <p role="alert" style={{ color: 'var(--danger)', margin: 0 }}>{error}</p> : null}
  </div>
}
