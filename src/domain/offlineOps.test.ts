import { beforeEach, describe, expect, it } from 'vitest'
import {
  assertOfflineOpenShift,
  assertOnlineForOp,
  hashRequestPayload,
  isOfflineAllowed,
  requiresOnline,
} from './offlineOps'
import {
  claimNextPending,
  isOfflineItemOwnedBy,
  markAttendanceCorrectionSubmitted,
  enqueueOfflineOp,
  listOfflineQueue,
  pendingOfflineCount,
  updateOfflineQueueItem,
} from '@/lib/offlineQueue'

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
  it('允許施工回報／待辦／出勤／定位／記帳暫存', () => {
    expect(isOfflineAllowed('construction_report')).toBe(true)
    expect(isOfflineAllowed('manual_todo')).toBe(true)
    expect(isOfflineAllowed('attendance_clock_in')).toBe(true)
    expect(isOfflineAllowed('location_checkin')).toBe(true)
    expect(isOfflineAllowed('expense_report')).toBe(true)
    expect(isOfflineAllowed('cash_receipt')).toBe(true)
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

describe('本機離線佇列', () => {
  it('enqueue 去重：同 clientOperationId 同內容回傳既有', () => {
    const id = '11111111-1111-1111-1111-111111111111'
    const first = enqueueOfflineOp({
      clientOperationId: id,
      operationType: 'manual_todo',
      payload: { title: 'A' },
    })
    const second = enqueueOfflineOp({
      clientOperationId: id,
      operationType: 'manual_todo',
      payload: { title: 'A' },
    })
    expect(second.clientOperationId).toBe(first.clientOperationId)
    expect(listOfflineQueue()).toHaveLength(1)
    expect(pendingOfflineCount()).toBe(1)
  })

  it('同 id 不同內容拒絕', () => {
    const id = '22222222-2222-2222-2222-222222222222'
    enqueueOfflineOp({
      clientOperationId: id,
      operationType: 'manual_todo',
      payload: { title: 'A' },
    })
    expect(() =>
      enqueueOfflineOp({
        clientOperationId: id,
        operationType: 'manual_todo',
        payload: { title: 'B' },
      }),
    ).toThrow(/IDEMPOTENCY/)
  })

  it('更新狀態後 pending 計數變化', () => {
    const item = enqueueOfflineOp({
      operationType: 'construction_report',
      payload: { siteId: 's1', body: 'ok' },
    })
    expect(pendingOfflineCount()).toBe(1)
    updateOfflineQueueItem(item.clientOperationId, { status: 'synced' })
    expect(pendingOfflineCount()).toBe(0)
  })
})


describe('離線出勤班次驗證', () => {
  const actor = { id: 'worker', organizationId: 'org-a' }
  const shift = { id: 'shift-1', userId: actor.id, organizationId: actor.organizationId, status: 'clocked_in', clockInAt: '2026-12-06T01:00:00Z' }
  const time = '2026-12-06T08:00:00Z'
  it('接受同日有效班次', () => expect(() => assertOfflineOpenShift(actor, actor.id, shift, time)).not.toThrow())
  it('拒絕無班次', () => expect(() => assertOfflineOpenShift(actor, actor.id, null, time)).toThrow(/有效的班次/))
  it('拒絕錯誤使用者', () => expect(() => assertOfflineOpenShift(actor, 'other', shift, time)).toThrow())
  it('拒絕跨組織班次', () => expect(() => assertOfflineOpenShift(actor, actor.id, { ...shift, organizationId: 'org-b' }, time)).toThrow())
  it('拒絕台灣時區跨日', () => expect(() => assertOfflineOpenShift(actor, actor.id, shift, '2026-12-06T16:00:00Z')).toThrow(/跨日/))
  it('拒絕無效時間', () => expect(() => assertOfflineOpenShift(actor, actor.id, shift, 'invalid')).toThrow(/時間不正確/))
  it('拒絕早於上班的時間', () => expect(() => assertOfflineOpenShift(actor, actor.id, shift, '2026-12-06T00:00:00Z')).toThrow(/時間不正確/))
  it('拒絕已下班班次', () => expect(() => assertOfflineOpenShift(actor, actor.id, { ...shift, status: 'clocked_out', clockOutAt: time }, time)).toThrow())
})


describe('離線草稿申請關聯及身分隔離', () => {
  const actor = { id: 'worker', organizationId: 'org-a' }
  const other = { id: 'other', organizationId: 'org-a' }
  const foreign = { id: 'worker', organizationId: 'org-b' }
  const createDraft = () => enqueueOfflineOp({ operationType: 'attendance_clock_in', payload: { userId: actor.id, organizationId: actor.organizationId, clockInAt: '2026-12-06T01:00:00Z' } })
  it('只允許草稿本人與原組織申領', () => {
    const item = createDraft()
    expect(isOfflineItemOwnedBy(item, actor)).toBe(true)
    expect(claimNextPending(other)).toBeNull()
    expect(claimNextPending(foreign)).toBeNull()
    expect(claimNextPending(actor)?.clientOperationId).toBe(item.clientOperationId)
  })
  it('不將缺少身分欄位的舊草稿分配給目前帳號', () => {
    enqueueOfflineOp({ operationType: 'manual_todo', payload: { title: 'legacy' } })
    expect(claimNextPending(actor)).toBeNull()
  })
  it('拒絕其他帳號及組織標記更正申請', () => {
    const item = createDraft()
    expect(() => markAttendanceCorrectionSubmitted(item.clientOperationId, other, 'correction-1')).toThrow()
    expect(() => markAttendanceCorrectionSubmitted(item.clientOperationId, foreign, 'correction-1')).toThrow()
  })
  it('保留原始資料與申請關聯，不再申領或重複標記', () => {
    const item = createDraft()
    const updated = markAttendanceCorrectionSubmitted(item.clientOperationId, actor, 'correction-1')
    expect(updated.status).toBe('correction_submitted')
    expect(updated.serverResourceId).toBe('correction-1')
    expect(updated.payload).toEqual(item.payload)
    expect(claimNextPending(actor)).toBeNull()
    expect(() => markAttendanceCorrectionSubmitted(item.clientOperationId, actor, 'correction-2')).toThrow()
  })
})
