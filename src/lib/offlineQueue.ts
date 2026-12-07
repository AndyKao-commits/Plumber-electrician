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
  void clientOperationId
  void patch
  throw new Error('歷史離線紀錄僅供查閱，不可修改或補送')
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
  void clientOperationId
  void actor
  void correctionId
  throw new Error('歷史離線紀錄僅供查閱，請使用正式出勤更正流程')
}
