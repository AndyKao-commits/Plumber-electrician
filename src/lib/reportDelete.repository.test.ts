import { beforeEach, describe, expect, it, vi } from 'vitest'
import { beginOnlineOperation } from './onlineOperation'
import { supabaseRepos } from './supabaseRepos'

const db = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), storageFrom: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { rpc: db.rpc, from: db.from, storage: { from: db.storageFrom } } }))
const id = '33333333-3333-4333-8333-333333333333'
const siteId = '44444444-4444-4444-8444-444444444444'
const photoUploadId = '55555555-5555-4555-8555-555555555555'
const preview = { id, siteId, photoUploadId, photoPreserved: true, revision: 'a'.repeat(32) }

describe('confirmed construction report deletion', () => {
  beforeEach(() => vi.resetAllMocks())
  it('uses the exact server preview and never deletes photo data implicitly', async () => {
    db.rpc.mockResolvedValue({ data: preview, error: null })
    const result = await supabaseRepos.getConstructionReportDeletePreview(id, () => {})
    expect(result).toEqual(preview)
    await expect(supabaseRepos.deleteConstructionReportConfirmed(id, result, () => {})).resolves.toBeUndefined()
    expect(db.rpc).toHaveBeenNthCalledWith(1, 'get_construction_report_delete_preview', { p_report_id: id })
    expect(db.rpc).toHaveBeenNthCalledWith(2, 'delete_construction_report_confirmed', { p_report_id: id, p_preview: preview })
    expect(db.from).not.toHaveBeenCalled()
    expect(db.storageFrom).not.toHaveBeenCalled()
  })
  it.each([
    { ...preview, id: siteId },
    { ...preview, siteId: '' },
    { ...preview, photoPreserved: false },
    { ...preview, revision: '' },
  ])('rejects malformed or mismatched preview %#', async invalid => {
    db.rpc.mockResolvedValue({ data: invalid, error: null })
    await expect(supabaseRepos.getConstructionReportDeletePreview(id, () => {})).rejects.toThrow(/未確認/)
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })
  it('rejects a different report before dispatch', async () => {
    await expect(supabaseRepos.deleteConstructionReportConfirmed(siteId, preview, () => {})).rejects.toThrow(/不符/)
    expect(db.rpc).not.toHaveBeenCalled()
  })
  it('never submits after a connection interruption, even after reconnect', async () => {
    const events = new EventTarget()
    const connection = beginOnlineOperation(events, () => true)
    try {
      db.rpc.mockResolvedValue({ data: preview, error: null })
      const result = await supabaseRepos.getConstructionReportDeletePreview(id, connection.assertConnected)
      events.dispatchEvent(new Event('offline'))
      events.dispatchEvent(new Event('online'))
      await expect(supabaseRepos.deleteConstructionReportConfirmed(id, result, connection.assertConnected)).rejects.toThrow(/網路中斷/)
      expect(db.rpc).toHaveBeenCalledTimes(1)
    } finally { connection.dispose() }
  })
  it('rejects unconfirmed deletion results, without retry or fallback', async () => {
    db.rpc.mockResolvedValue({ data: null, error: null })
    await expect(supabaseRepos.deleteConstructionReportConfirmed(id, preview, () => {})).rejects.toThrow(/未確認/)
    expect(db.rpc).toHaveBeenCalledTimes(1)
    expect(db.from).not.toHaveBeenCalled()
  })
  it('does not fall back after server refusal', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { message: '回報已變更，請重新確認' } })
    await expect(supabaseRepos.deleteConstructionReportConfirmed(id, preview, () => {})).rejects.toThrow(/重新確認/)
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })
  it('uses the combined endpoint only for explicit photo deletion', async () => {
    db.rpc.mockResolvedValue({ data: preview, error: null })
    await expect(supabaseRepos.deleteConstructionReportConfirmed(id, preview, () => {}, true)).resolves.toBeUndefined()
    expect(db.rpc).toHaveBeenCalledWith('delete_construction_report_with_photo_confirmed', { p_report_id: id, p_preview: preview })
    expect(db.storageFrom).not.toHaveBeenCalled()
  })
  it('rejects combined deletion without an attached photo before dispatch', async () => {
    await expect(supabaseRepos.deleteConstructionReportConfirmed(id, { ...preview, photoUploadId: null, photoPreserved: false }, () => {}, true)).rejects.toThrow(/沒有可清除/)
    expect(db.rpc).not.toHaveBeenCalled()
  })
  it('never falls back to report-only deletion when combined endpoint refuses', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { message: '照片為共用' } })
    await expect(supabaseRepos.deleteConstructionReportConfirmed(id, preview, () => {}, true)).rejects.toThrow(/共用/)
    expect(db.rpc).toHaveBeenCalledTimes(1)
    expect(db.storageFrom).not.toHaveBeenCalled()
  })
})
