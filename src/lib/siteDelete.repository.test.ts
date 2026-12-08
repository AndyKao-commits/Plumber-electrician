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

describe('confirmed full site purge', () => {
 const preview = {
  site_id:sid, site_name:'測試案件', fk_paths:[],
  known_attachment_inventory:{known_distinct_paths:1,eligible_paths:1,shared_or_conflicting:0,manual_review_paths:0,catalog_missing:0},
  attendance_salary_inventory:{shared_attendance:0}, shared_or_unresolved_salary_statements:0,
  cross_site_finance_links:0,exact_site_href_notices:0,known_site_line_drafts:0,salary_statements_referencing_site_entries:0,
  inventory_only:true as const,storage_verified:false as const,field_scope_fingerprint:'server-original',
 }
 beforeEach(() => vi.resetAllMocks())
 it('preserves exact server preview including fingerprints', async () => {
  db.rpc.mockResolvedValue({data:preview,error:null})
  const result = await supabaseRepos.getSitePurgePreview(actor,sid,()=>{})
  expect(result).toEqual(preview)
  expect(db.rpc).toHaveBeenCalledWith('get_site_purge_inventory',{p_site_id:sid})
 })
 it('does not submit wrong name or interrupted operation', async () => {
  await expect(supabaseRepos.deleteSitePermanently(actor,sid,'wrong',preview,()=>{})).rejects.toThrow()
  await expect(supabaseRepos.deleteSitePermanently(actor,sid,preview.site_name,preview,()=>{throw new Error('offline')})).rejects.toThrow()
  expect(db.rpc).not.toHaveBeenCalled()
 })
 it('only executes the confirmed RPC and reports remaining attachments', async () => {
  db.rpc.mockResolvedValue({data:{site_id:sid,storage_pending:1},error:null})
  await expect(supabaseRepos.deleteSitePermanently(actor,sid,preview.site_name,preview,()=>{})).resolves.toEqual({siteId:sid,storagePending:1})
  expect(db.rpc).toHaveBeenCalledWith('delete_site_permanently',{p_site_id:sid,p_confirm_name:preview.site_name,p_expected_inventory:preview})
  expect(db.from).not.toHaveBeenCalled()
 })
 it('does not fall back to legacy RPC when new endpoint fails', async () => {
  db.rpc.mockResolvedValue({data:null,error:{message:'permission denied'}})
  await expect(supabaseRepos.deleteSitePermanently(actor,sid,preview.site_name,preview,()=>{})).rejects.toThrow()
  expect(db.rpc).toHaveBeenCalledTimes(1)
 })
 it('lists manual recovery without any removal', async () => {
  const data=[{site_id:sid,site_name:'測試案件',requested_at:'2026-12-08T00:00:00Z',pending_count:1}]
  db.rpc.mockResolvedValue({data,error:null})
  await expect(supabaseRepos.listPendingSitePurgeCleanups(actor,()=>{})).resolves.toEqual(data)
  expect(db.rpc).toHaveBeenCalledWith('list_pending_site_purge_cleanups')
 })
})
