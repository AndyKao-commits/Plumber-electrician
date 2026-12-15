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

  it('does not accept clock in or out after an interrupted atomic address write', async () => {
    db.rpc.mockImplementation(async () => {
      interrupt()
      return { data: { id: sid, organization_id: actor.organizationId, user_id: actor.id }, error: null }
    })
    const location = {
      latitude: 25.05,
      longitude: 121.52,
      locationLabel: '臺北市 中山區',
      locationAddress: '臺北市 中山區 南京東路',
      assertConnected: connection.assertConnected,
    }
    await expect(supabaseRepos.clockIn({ userId: actor.id, ...location })).rejects.toThrow(/網路中斷/)
    expect(db.rpc).toHaveBeenCalledWith('clock_in_with_address_atomic', expect.any(Object))
    connection.dispose()
    connection = beginOnlineOperation(events, () => true)
    db.rpc.mockImplementation(async () => {
      interrupt()
      return { data: { id: sid, organization_id: actor.organizationId, user_id: actor.id }, error: null }
    })
    await expect(supabaseRepos.clockOut({ userId: actor.id, ...location, assertConnected: connection.assertConnected })).rejects.toThrow(/網路中斷/)
    expect(db.rpc).toHaveBeenCalledWith('clock_out_with_address_atomic', expect.any(Object))
  })
})
