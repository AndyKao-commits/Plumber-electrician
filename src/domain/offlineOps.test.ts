import { beforeEach, describe, expect, it } from 'vitest'
import {
  assertOnlineForOp,
  hashRequestPayload,
  isOfflineAllowed,
  requiresOnline,
} from './offlineOps'
import {
  claimNextPending,
  removeSyncedOfflineItems,
  markAttendanceCorrectionSubmitted,
  updateOfflineQueueItem,
  enqueueOfflineOp,
  listOfflineQueue,
} from '@/lib/offlineQueue'
import { upsertFormalAttendanceDraft, patchFormalAttendanceDraft, removeFormalAttendanceDraft, removeFormalAttendanceDraftByClientOp, listFormalAttendanceDrafts } from '@/lib/formalOfflineDrafts'
import type { AttendanceRecord } from '@/domain/types'
import { flushOfflineQueue, startOfflineSyncListeners } from '@/lib/offlineSync'

function installMemoryLocalStorage() {
  const store = new Map<string, string>()
  const memory = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v))
    },
    removeItem: (k: string) => {
      store.delete(k)
    },
    clear: () => store.clear(),
    get length() {
      return store.size
    },
    key: (i: number) => [...store.keys()][i] ?? null,
  }
  Object.defineProperty(globalThis, 'localStorage', {
    value: memory,
    configurable: true,
  })
}

beforeEach(() => {
  installMemoryLocalStorage()
  localStorage.clear()
})

describe('離線操作分類', () => {
  it.each(['construction_report','manual_todo','attendance_clock_in','attendance_clock_out','attendance_assign_site','location_checkin','expense_report','cash_receipt','unknown'])('禁止離線執行 %s', op => {
    expect(isOfflineAllowed(op)).toBe(false)
    expect(requiresOnline(op)).toBe(true)
    expect(() => assertOnlineForOp(op, false)).toThrow(/需連線/)
    expect(() => assertOnlineForOp(op, true)).not.toThrow()
  })

  it('採購核准／庫存／報價發布必須連線', () => {
    expect(requiresOnline('purchase_approve')).toBe(true)
    expect(requiresOnline('inventory_inbound')).toBe(true)
    expect(requiresOnline('quote_publish')).toBe(true)
    expect(() => assertOnlineForOp('purchase_approve', false)).toThrow(/需連線/)
    expect(() => assertOnlineForOp('purchase_approve', true)).not.toThrow()
  })
})

describe('INT-10 冪等 hash', () => {
  it('相同內容相同 hash；鍵序無關', () => {
    const a = hashRequestPayload({ b: 1, a: 2 })
    const b = hashRequestPayload({ a: 2, b: 1 })
    expect(a).toBe(b)
  })

  it('不同內容不同 hash', () => {
    expect(hashRequestPayload({ x: 1 })).not.toBe(hashRequestPayload({ x: 2 }))
  })
})

describe('停用離線操作及保留歷史資料', () => {
  it.each(['construction_report','manual_todo','attendance_clock_in','attendance_clock_out','attendance_assign_site','location_checkin','expense_report','cash_receipt'] as const)('拒絕新增 %s', operationType => {
    expect(() => enqueueOfflineOp({ operationType, payload: {} })).toThrow(/不支援離線操作/)
    expect(listOfflineQueue()).toHaveLength(0)
  })
  it('手動同步及啟動監聽均不修改既有紀錄', async () => {
    const legacy = [{ clientOperationId: 'legacy-1', operationType: 'attendance_clock_in', payload: { userId: 'worker', organizationId: 'org-a' }, requestHash: 'legacy', status: 'pending', attempts: 0, createdAt: '2026-12-06T01:00:00Z', updatedAt: '2026-12-06T01:00:00Z' }]
    const before = JSON.stringify(legacy)
    localStorage.setItem('eg.offlineQueue.v1', before)
    startOfflineSyncListeners()
    expect(await flushOfflineQueue()).toEqual({ processed: 0, synced: 0, failed: 0, conflict: 0 })
    expect(() => enqueueOfflineOp({ operationType: 'manual_todo', payload: {} })).toThrow(/不支援離線操作/)
    expect(localStorage.getItem('eg.offlineQueue.v1')).toBe(before)
  })
})

describe('歷史離線資料不可自動領取或清理', () => {
  it('保留待處理及已同步紀錄，禁止修改歷史紀錄或標記補送', () => {
    const actor = { id: 'worker', organizationId: 'org-a' }
    const pending = { clientOperationId: 'legacy-1', operationType: 'attendance_clock_in', payload: { userId: actor.id, organizationId: actor.organizationId }, requestHash: 'legacy', status: 'pending', attempts: 0, createdAt: '2020-01-01T00:00:00Z', updatedAt: '2020-01-01T00:00:00Z' }
    const before = JSON.stringify([pending, { ...pending, clientOperationId: 'legacy-2', status: 'synced' }])
    localStorage.setItem('eg.offlineQueue.v1', before)
    expect(claimNextPending(actor)).toBeNull()
    expect(removeSyncedOfflineItems(0)).toBe(0)
    expect(localStorage.getItem('eg.offlineQueue.v1')).toBe(before)
    expect(() => markAttendanceCorrectionSubmitted('legacy-1', actor, 'correction-1')).toThrow(/僅供查閱/)
    expect(() => updateOfflineQueueItem('legacy-1', { status: 'synced' })).toThrow(/僅供查閱/)
    expect(localStorage.getItem('eg.offlineQueue.v1')).toBe(before)
    expect(listOfflineQueue()).toHaveLength(2)
    expect(listOfflineQueue().find(row => row.clientOperationId === 'legacy-2')).toMatchObject({ status: 'synced', attempts: 0 })
  })
  it('禁止新增、修改及刪除正式歷史草稿', () => {
    const record = { id: 'pending-legacy-1', userId: 'worker', clockInAt: '2020-01-01T00:00:00Z', status: 'clocked_in' } as AttendanceRecord
    const before = JSON.stringify([record])
    localStorage.setItem('eg.formalOfflineAttendance.v1', before)
    expect(() => upsertFormalAttendanceDraft(record)).toThrow(/不支援離線操作/)
    expect(patchFormalAttendanceDraft('worker', { id: record.id })).toBeNull()
    removeFormalAttendanceDraft(record.id)
    removeFormalAttendanceDraftByClientOp('legacy-1')
    expect(localStorage.getItem('eg.formalOfflineAttendance.v1')).toBe(before)
    expect(listFormalAttendanceDrafts('worker')).toEqual([record])
  })
})
