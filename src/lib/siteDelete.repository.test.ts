import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUser, SiteProject } from '@/domain/types'
import { supabaseRepos } from './supabaseRepos'

const db = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { from: db.from, rpc: db.rpc } }))
const sid = '33333333-3333-4333-8333-333333333333'
const actor = { id: '11111111-1111-4111-8111-111111111111', organizationId: '22222222-2222-4222-8222-222222222222', role: 'boss' } as AppUser
const site = { id: sid, organizationId: actor.organizationId, name: '測試案件' } as SiteProject


describe('site deletion repository fail-closed checks', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(supabaseRepos, 'getSite').mockResolvedValue(site)
    vi.spyOn(supabaseRepos, 'listExpenseReports').mockResolvedValue([])
    vi.spyOn(supabaseRepos, 'listCashReceipts').mockResolvedValue([])
    vi.spyOn(supabaseRepos, 'listQuotations').mockResolvedValue([])
    vi.spyOn(supabaseRepos, 'listPhotoUploads').mockResolvedValue([])
    vi.spyOn(supabaseRepos, 'appendAuditLog').mockImplementation(async () => undefined as never)
  })
  afterEach(() => vi.restoreAllMocks())

  it.each(['photo_uploads', 'attendance', 'site_defects'])('rejects failed impact lookup for %s', async (failedTable) => {
    db.from.mockImplementation((table: string) => ({
      select: vi.fn().mockReturnThis(), neq: vi.fn().mockReturnThis(), not: vi.fn().mockReturnThis(),
      eq: vi.fn().mockResolvedValue(table === failedTable
        ? { count: null, error: { message: 'permission denied' } }
        : { count: 0, error: null }),
    }))
    await expect(supabaseRepos.getSiteDeleteImpact(actor, sid)).rejects.toThrow()
  })

  it('uses exact counts rather than the limited photo gallery', async () => {
    db.from.mockImplementation((table: string) => ({
      select: vi.fn().mockReturnThis(), neq: vi.fn().mockReturnThis(), not: vi.fn().mockReturnThis(),
      eq: vi.fn().mockResolvedValue({ count: table === 'photo_uploads' ? 201 : 0, error: null }),
    }))
    await expect(supabaseRepos.getSiteDeleteImpact(actor, sid)).resolves.toMatchObject({ photoCount: 201 })
    expect(supabaseRepos.listPhotoUploads).not.toHaveBeenCalled()
  })

  it('uses exactly one atomic RPC and no separate Storage or table writes', async () => {
    db.rpc.mockResolvedValue({ data: sid, error: null })
    const remove = vi.spyOn(supabaseRepos, 'deletePhotoUploads')
    await expect(supabaseRepos.deleteSite(actor, sid)).resolves.toBeUndefined()
    expect(db.rpc).toHaveBeenCalledTimes(1)
    expect(db.rpc).toHaveBeenCalledWith('delete_site_atomic', { p_site_id: sid })
    expect(db.from).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(supabaseRepos.appendAuditLog).not.toHaveBeenCalled()
  })

  it.each(['案件已有歷史資料，請結案封存', 'column missing in schema cache', 'permission denied'])('does not fall back on RPC failure: %s', async (message) => {
    db.rpc.mockResolvedValue({ data: null, error: { message } })
    await expect(supabaseRepos.deleteSite(actor, sid)).rejects.toThrow()
    expect(db.rpc).toHaveBeenCalledTimes(1)
    expect(db.from).not.toHaveBeenCalled()
  })

  it('does not report success when RPC returns no deleted site ID', async () => {
    db.rpc.mockResolvedValue({ data: null, error: null })
    await expect(supabaseRepos.deleteSite(actor, sid)).rejects.toThrow(/未確認刪除/)
    expect(db.from).not.toHaveBeenCalled()
  })
})
