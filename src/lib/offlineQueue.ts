import {
  type OfflineAllowedOp,
} from '@/domain/offlineOps'

export type OfflineQueueStatus =
  | 'pending'
  | 'syncing'
  | 'synced'
  | 'failed'
  | 'conflict'
  | 'correction_submitted'

export interface OfflineQueueItem {
  clientOperationId: string
  operationType: OfflineAllowedOp
  payload: Record<string, unknown>
  requestHash: string
  status: OfflineQueueStatus
  attempts: number
  lastError?: string | null
  serverResourceId?: string | null
  createdAt: string
  updatedAt: string
}

const STORAGE_KEY = 'eg.offlineQueue.v1'
const MAX_ATTEMPTS = 8

function readAll(): OfflineQueueItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as OfflineQueueItem[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeAll(items: OfflineQueueItem[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
}

export function listOfflineQueue(): OfflineQueueItem[] {
  return readAll().sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export function pendingOfflineCount(): number {
  return readAll().filter((i) => i.status === 'pending' || i.status === 'failed').length
}

export function enqueueOfflineOp(input: {
  operationType: OfflineAllowedOp
  payload: Record<string, unknown>
  clientOperationId?: string
}): OfflineQueueItem {
  void input
  throw new Error('目前不支援離線操作，請重新連線後再試')
}

export function updateOfflineQueueItem(
  clientOperationId: string,
  patch: Partial<
    Pick<
      OfflineQueueItem,
      'status' | 'attempts' | 'lastError' | 'serverResourceId' | 'updatedAt'
    >
  >,
): OfflineQueueItem | null {
  const all = readAll()
  const idx = all.findIndex((i) => i.clientOperationId === clientOperationId)
  if (idx < 0) return null
  const updated: OfflineQueueItem = {
    ...all[idx],
    ...patch,
    updatedAt: patch.updatedAt ?? new Date().toISOString(),
  }
  all[idx] = updated
  writeAll(all)
  return updated
}

/** Historical records are retained; automatic cleanup and replay are disabled. */
export function removeSyncedOfflineItems(olderThanMs = 1000 * 60 * 60 * 24): number {
  void olderThanMs
  return 0
}

export function claimNextPending(actor?: { id: string; organizationId: string }): OfflineQueueItem | null {
  void actor
  return null
}

export function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine
}

export const OFFLINE_QUEUE_MAX_ATTEMPTS = MAX_ATTEMPTS

/** Missing legacy ownership is not evidence that a draft belongs to this account. */
export function isOfflineItemOwnedBy(item: OfflineQueueItem, actor: { id: string; organizationId: string }): boolean {
  return item.payload.userId === actor.id && item.payload.organizationId === actor.organizationId
}

export function markAttendanceCorrectionSubmitted(clientOperationId: string, actor: { id: string; organizationId: string }, correctionId: string): OfflineQueueItem {
  const item = readAll().find(i => i.clientOperationId === clientOperationId)
  if (!item || !isOfflineItemOwnedBy(item, actor) || !item.operationType.startsWith('attendance_') || !correctionId || item.status === 'synced' || item.status === 'correction_submitted') {
    throw new Error('無法更新此出勤草稿')
  }
  const updated = updateOfflineQueueItem(clientOperationId, { status: 'correction_submitted', serverResourceId: correctionId, lastError: null })
  if (!updated) throw new Error('找不到原始出勤草稿')
  return updated
}
