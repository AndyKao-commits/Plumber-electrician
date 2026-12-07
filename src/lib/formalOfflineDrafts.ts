/** Legacy formal attendance drafts are read-only; never delete historical data. */
import type { AttendanceRecord } from '@/domain/types'

const ATT_KEY = 'eg.formalOfflineAttendance.v1'

function readAttendance(): AttendanceRecord[] {
  try {
    const raw = localStorage.getItem(ATT_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as AttendanceRecord[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function upsertFormalAttendanceDraft(record: AttendanceRecord) {
  void record
  throw new Error('目前不支援離線操作，請重新連線後再試')
}

export function getFormalOpenAttendanceDraft(
  userId: string,
): AttendanceRecord | null {
  return (
    readAttendance().find(
      (r) => r.userId === userId && r.status === 'clocked_in' && !r.clockOutAt,
    ) ?? null
  )
}

export function listFormalAttendanceDrafts(userId: string): AttendanceRecord[] {
  return readAttendance()
    .filter((r) => r.userId === userId)
    .sort((a, b) => b.clockInAt.localeCompare(a.clockInAt))
}

export function patchFormalAttendanceDraft(
  userId: string,
  patch: Partial<AttendanceRecord> & { matchOpen?: boolean },
): AttendanceRecord | null {
  void userId
  void patch
  return null
}

export function removeFormalAttendanceDraft(id: string) {
  void id
}

export function removeFormalAttendanceDraftByClientOp(clientOperationId: string) {
  void clientOperationId
}
