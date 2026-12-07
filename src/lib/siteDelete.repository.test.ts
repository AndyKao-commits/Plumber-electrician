import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUser, SiteProject } from '@/domain/types'
import { buildSiteDeleteImpact } from '@/domain/siteDeleteImpact'
import { supabaseRepos } from './supabaseRepos'

const db = vi.hoisted(() => ({ from: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { from: db.from } }))
const sid = '33333333-3333-4333-8333-333333333333'
const actor = { id: '11111111-1111-4111-8111-111111111111', organizationId: '22222222-2222-4222-8222-222222222222', role: 'boss' } as AppUser
const site = { id: sid, organizationId: actor.organizationId, name: '測試案件' } as SiteProject
const impact = buildSiteDeleteImpact({
  siteId: sid, siteName: site.name, photoCount: 0, pendingExpenseCount: 0,
  confirmedExpenseCount: 0, pendingReceiptCount: 0, confirmedReceiptCount: 0,
  attendanceCount: 0, quoteCount: 0, defectCount: 0,
})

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

  it('does not start deletion when the gallery is incomplete', async () => {
    vi.spyOn(supabaseRepos, 'getSiteDeleteImpact').mockResolvedValue({ ...impact, photoCount: 201 })
    const remove = vi.spyOn(supabaseRepos, 'deletePhotoUploads')
    await expect(supabaseRepos.deleteSite(actor, sid)).rejects.toThrow(/照片/)
    expect(remove).not.toHaveBeenCalled()
    expect(db.from).not.toHaveBeenCalled()
  })

  it.each(['expense_reports', 'cash_receipt_reports', 'site_members'])('stops on a failed %s write, including schema errors', async (failedTable) => {
    vi.spyOn(supabaseRepos, 'getSiteDeleteImpact').mockResolvedValue(impact)
    db.from.mockImplementation((table: string) => ({
      update: vi.fn().mockReturnThis(), delete: vi.fn().mockReturnThis(),
      eq: vi.fn().mockResolvedValue({ error: table === failedTable ? { message: 'column missing in schema cache' } : null }),
    }))
    await expect(supabaseRepos.deleteSite(actor, sid)).rejects.toThrow()
    expect(db.from).not.toHaveBeenCalledWith('sites')
    expect(supabaseRepos.appendAuditLog).not.toHaveBeenCalled()
  })

  it('does not report success when RLS silently deletes no site row', async () => {
    vi.spyOn(supabaseRepos, 'getSiteDeleteImpact').mockResolvedValue(impact)
    db.from.mockImplementation((table: string) => ({
      update: vi.fn().mockReturnThis(), delete: vi.fn().mockReturnThis(),
      eq: table === 'sites' ? vi.fn().mockReturnThis() : vi.fn().mockResolvedValue({ error: null }),
      select: vi.fn().mockResolvedValue({ data: [], error: null }),
    }))
    await expect(supabaseRepos.deleteSite(actor, sid)).rejects.toThrow(/未確認刪除/)
    expect(supabaseRepos.appendAuditLog).not.toHaveBeenCalled()
  })
})
