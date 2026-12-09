import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { isBossLike } from '@/domain/roleGroups'
import { useUser } from '@/hooks/useUser'
import { toUserMessage } from '@/lib/errors'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { formatTaipei } from '@/lib/time'

export function LocationDeleteButton({ locationId }: { locationId: string }) {
  const { user, isFormalMode } = useUser()
  const queryClient = useQueryClient()
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!isFormalMode || !isBossLike(user)) return null

  async function remove() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await runOnlineOperation(async assertConnected => {
        const preview = await supabaseRepos.getLocationCheckinDeletePreview(locationId, assertConnected)
        if (!window.confirm('確定永久刪除 ' + formatTaipei(preview.recordedAt, 'yyyy/MM/dd HH:mm') +
          ' 的地點紀錄？\n上下班時間、目前工地指派及薪資均不變更。')) return
        await supabaseRepos.deleteLocationCheckinConfirmed(locationId, preview, assertConnected)
      })
    } catch (e) {
      setError(toUserMessage(e, '地點刪除未確認，請重新整理後核對'))
    } finally {
      void queryClient.invalidateQueries({ queryKey: ['attendance-timeline'] })
      void queryClient.invalidateQueries({ queryKey: ['team'] })
      lock.current = false
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void remove()}>
        {busy ? '處理中…' : '刪除地點'}
      </button>
      {error ? <p role="alert" style={{ color: 'var(--danger)', margin: 0 }}>{error}</p> : null}
    </div>
  )
}
