import { beforeEach, describe, expect, it, vi } from 'vitest'
import { beginOnlineOperation } from './onlineOperation'
import { supabaseRepos } from './supabaseRepos'

const db = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { rpc: db.rpc, from: db.from } }))
const id = '33333333-3333-4333-8333-333333333333'
const userId = '44444444-4444-4444-8444-444444444444'
const preview = { id, userId, attendanceId: null, siteId: null, recordedAt: '2026-12-08T00:00:00Z', source: 'web_gps', revision: 'a'.repeat(32) }

describe('confirmed location deletion', () => {
  beforeEach(() => vi.resetAllMocks())
  it('submits the exact preview and never writes attendance directly', async () => {
    db.rpc.mockResolvedValue({ data: preview, error: null })
    const result = await supabaseRepos.getLocationCheckinDeletePreview(id, () => {})
    await expect(supabaseRepos.deleteLocationCheckinConfirmed(id, result, () => {})).resolves.toBeUndefined()
    expect(db.rpc).toHaveBeenNthCalledWith(1, 'get_location_checkin_delete_preview', { p_location_id: id })
    expect(db.rpc).toHaveBeenNthCalledWith(2, 'delete_location_checkin_confirmed', { p_location_id: id, p_preview: preview })
    expect(db.from).not.toHaveBeenCalled()
  })
  it.each([{ ...preview, id: userId }, { ...preview, recordedAt: '' }, { ...preview, attendanceId: '' }])('rejects malformed preview %#', async invalid => {
    db.rpc.mockResolvedValue({ data: invalid, error: null })
    await expect(supabaseRepos.getLocationCheckinDeletePreview(id, () => {})).rejects.toThrow(/未確認/)
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })
  it('does not send a mismatched confirmation', async () => {
    await expect(supabaseRepos.deleteLocationCheckinConfirmed(userId, preview, () => {})).rejects.toThrow(/不符/)
    expect(db.rpc).not.toHaveBeenCalled()
  })
  it('does not resume the operation after a disconnect', async () => {
    const events = new EventTarget()
    const guard = beginOnlineOperation(events, () => true)
    try {
      db.rpc.mockResolvedValue({ data: preview, error: null })
      const result = await supabaseRepos.getLocationCheckinDeletePreview(id, guard.assertConnected)
      events.dispatchEvent(new Event('offline'))
      events.dispatchEvent(new Event('online'))
      await expect(supabaseRepos.deleteLocationCheckinConfirmed(id, result, guard.assertConnected)).rejects.toThrow(/網路中斷/)
      expect(db.rpc).toHaveBeenCalledTimes(1)
    } finally { guard.dispose() }
  })
  it('requires server confirmation without fallback', async () => {
    db.rpc.mockResolvedValue({ data: null, error: null })
    await expect(supabaseRepos.deleteLocationCheckinConfirmed(id, preview, () => {})).rejects.toThrow(/未確認/)
    expect(db.rpc).toHaveBeenCalledTimes(1)
    expect(db.from).not.toHaveBeenCalled()
  })
})
