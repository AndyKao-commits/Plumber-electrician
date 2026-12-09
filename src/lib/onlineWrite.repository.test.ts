import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUser } from '@/domain/types'
import { beginOnlineOperation } from './onlineOperation'
import { supabaseRepos } from './supabaseRepos'

const db = vi.hoisted(() => ({ from: vi.fn(), upload: vi.fn(), storageFrom: vi.fn(), rpc: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { from: db.from, rpc: db.rpc, storage: { from: db.storageFrom } } }))
const actor = { id: '11111111-1111-4111-8111-111111111111', organizationId: '22222222-2222-4222-8222-222222222222', role: 'boss', name: 'CI owner' } as AppUser
const sid = '33333333-3333-4333-8333-333333333333'

describe('interrupted repository writes', () => {
  const events = new EventTarget()
  let connection: ReturnType<typeof beginOnlineOperation>
  function interrupt() {
    events.dispatchEvent(new Event('offline'))
    events.dispatchEvent(new Event('online'))
  }
  beforeEach(() => {
    vi.resetAllMocks()
    connection = beginOnlineOperation(events, () => true)
    vi.spyOn(supabaseRepos, 'getCurrentUser').mockResolvedValue(actor)
    db.storageFrom.mockReturnValue({ upload: db.upload })
  })
  afterEach(() => { connection.dispose(); vi.restoreAllMocks() })

  it('does not create receipt metadata after interrupted Storage upload', async () => {
    db.upload.mockImplementation(async () => { interrupt(); return { error: null } })
    await expect(supabaseRepos.uploadReceiptPhoto({
      file: { type: 'image/jpeg', size: 123 } as File,
      assertConnected: connection.assertConnected,
    })).rejects.toThrow(/附件可能已上傳/)
    expect(db.upload).toHaveBeenCalledTimes(1)
    expect(db.from).not.toHaveBeenCalled()
  })

  it.each(['expense', 'receipt', 'advance'] as const)('does not insert %s after interrupted site lookup', async kind => {
    vi.spyOn(supabaseRepos, 'listSites').mockImplementation(async () => {
      interrupt()
      return [{ id: sid, name: 'CI site' }] as Awaited<ReturnType<typeof supabaseRepos.listSites>>
    })
    vi.spyOn(supabaseRepos, 'getOrgSpendSettings').mockResolvedValue({ reportReviewThresholdNtd: 100 } as Awaited<ReturnType<typeof supabaseRepos.getOrgSpendSettings>>)
    const input = { siteId: sid, amount: 50, item: '材料', assertConnected: connection.assertConnected }
    const result = kind === 'expense' ? supabaseRepos.createExpenseReport(actor, input)
      : kind === 'receipt' ? supabaseRepos.createCashReceipt(actor, input)
      : supabaseRepos.createEmployeeAdvance(actor, input)
    await expect(result).rejects.toThrow(/網路中斷/)
    expect(db.from).not.toHaveBeenCalled()
  })

  it('does not clock in or out after interrupted shift lookup', async () => {
    const open = vi.spyOn(supabaseRepos, 'getOpenAttendance').mockImplementation(async () => {
      interrupt()
      return null
    })
    await expect(supabaseRepos.clockIn({ userId: actor.id, assertConnected: connection.assertConnected })).rejects.toThrow(/網路中斷/)
    expect(db.from).not.toHaveBeenCalled()
    connection.dispose()
    connection = beginOnlineOperation(events, () => true)
    open.mockImplementation(async () => {
      interrupt()
      return { id: sid } as NonNullable<Awaited<ReturnType<typeof supabaseRepos.getOpenAttendance>>>
    })
    await expect(supabaseRepos.clockOut(actor.id, connection.assertConnected)).rejects.toThrow(/網路中斷/)
    expect(db.from).not.toHaveBeenCalled()
  })
})
