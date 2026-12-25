import { assertPermission, assertSameOrganization, PERMISSIONS } from '@/domain/permissions'
import { isUuid, requireUuid } from '@/lib/ids'
import { assertCanAccessSite, filterSitesByAccess } from '@/domain/siteAccess'
import { assertFeature } from '@/domain/featureAccess'
import { isBossLike, permissionRoleOf } from '@/domain/roleGroups'
import { assertSiteStatus, assertSiteStatusTransition } from '@/domain/siteStatus'
import { buildSiteDeleteImpact } from '@/domain/siteDeleteImpact'
import { parseSitePurgePreview, parsePendingSiteCleanups, type SitePurgePreview } from '@/domain/sitePurgePreview'
import type { AppUser, DefectSeverity, SiteDefect, SiteProject } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { sb } from './client'
import type { RepositoryContext } from './context'

function mapSite(row: Record<string, unknown>): SiteProject {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    name: String(row.name),
    kind: row.kind as SiteProject['kind'],
    status: row.status as SiteProject['status'],
    address: (row.address as string | null) ?? undefined,
    customerName: (row.customer_name as string | null) ?? undefined,
    notes: (row.notes as string | null) ?? undefined,
    warrantyUntil: (row.warranty_until as string | null) ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    version: Number(row.version ?? 1),
  }
}

export const sitesRepos = {
  async listAllowedSiteIds(userId: string): Promise<string[]> {
    const { data, error } = await sb()
      .from('site_members')
      .select('site_id')
      .eq('user_id', requireUuid(userId, '使用者'))
    if (error) throw new AppError(toUserMessage(error, '無法讀取工地權限'))
    return (data ?? []).map((r) => String(r.site_id))
  },

  async orgHasSiteAssignments(organizationId: string): Promise<boolean> {
    const { count, error } = await sb()
      .from('site_members')
      .select('site_id', { count: 'exact', head: true })
      .eq('organization_id', organizationId)
    if (error || count === null) throw new AppError(toUserMessage(error, '無法確認工地授權範圍'))
    return count > 0
  },

  async listSiteMemberIds(siteId: string): Promise<string[]> {
    const { data, error } = await sb()
      .from('site_members')
      .select('user_id')
      .eq('site_id', requireUuid(siteId, '工地'))
    if (error) throw new AppError(toUserMessage(error, '無法讀取工地成員'))
    return (data ?? []).map((r) => String(r.user_id))
  },

  async setSiteMembers(
    actor: AppUser,
    siteId: string,
    userIds: string[],
  ): Promise<void> {
    if (!isBossLike(actor)) throw new AppError('僅管理員可設定工地權限')
    const sid = requireUuid(siteId, '工地')
    const ids = [...new Set(userIds.map(uid => requireUuid(uid, '成員')))]
    const { data, error } = await sb().rpc('set_site_members_atomic', { p_site_id: sid, p_user_ids: ids })
    if (error) throw new AppError(toUserMessage(error, '無法更新工地權限'))
    if (data !== sid) throw new AppError('未確認工地權限更新，請重新整理確認結果')
  },

  async listSites(actor?: AppUser): Promise<SiteProject[]> {
    if (actor) {
      assertPermission(permissionRoleOf(actor), PERMISSIONS.SITE_READ, {
        financeAuthorized: actor.financeAuthorized,
      })
    }
    const { data, error } = await sb()
      .from('sites')
      .select(
        'id, organization_id, name, kind, status, address, customer_name, notes, warranty_until, created_at, updated_at, version',
      )
      .order('updated_at', { ascending: false })
    if (error) throw new AppError(toUserMessage(error, '無法載入工地列表'))
    const sites = (data ?? []).map((row) => mapSite(row))
    if (!actor || isBossLike(actor)) return sites
    const [allowed, orgHasAssignments] = await Promise.all([
      this.listAllowedSiteIds(actor.id),
      this.orgHasSiteAssignments(actor.organizationId),
    ])
    return filterSitesByAccess({
      role: actor.role,
      accessTemplate: actor.accessTemplate,
      sites,
      allowedSiteIds: allowed,
      orgHasAssignments,
    })
  },

  async getSite(id: string, actor?: AppUser): Promise<SiteProject | null> {
    // Invalid route ids must not hit Postgres or crash the page.
    if (!isUuid(id)) return null
    if (actor) {
      assertPermission(permissionRoleOf(actor), PERMISSIONS.SITE_READ, {
        financeAuthorized: actor.financeAuthorized,
      })
    }
    const { data, error } = await sb()
      .from('sites')
      .select(
        'id, organization_id, name, kind, status, address, customer_name, notes, warranty_until, created_at, updated_at, version',
      )
      .eq('id', id)
      .maybeSingle()
    if (error) throw new AppError(toUserMessage(error, '無法載入工地'))
    if (!data) return null
    const site = mapSite(data)
    if (actor) assertSameOrganization(actor.organizationId, site.organizationId)
    if (actor && !isBossLike(actor)) {
      const [allowed, orgHasAssignments] = await Promise.all([
        this.listAllowedSiteIds(actor.id),
        this.orgHasSiteAssignments(actor.organizationId),
      ])
      assertCanAccessSite({
        role: actor.role,
        accessTemplate: actor.accessTemplate,
        siteId: site.id,
        allowedSiteIds: allowed,
        orgHasAssignments,
      })
    }
    return site
  },

  async createSite(
    actor: AppUser,
    input: {
      name: string
      kind: SiteProject['kind']
      address?: string
      customerName?: string
      warrantyUntil?: string | null
    },
  ): Promise<SiteProject> {
    assertPermission(permissionRoleOf(actor), PERMISSIONS.SITE_WRITE, {
      financeAuthorized: actor.financeAuthorized,
    })
    // organization_id set by DB trigger from current_user_org_id()
    const { data, error } = await sb()
      .from('sites')
      .insert({
        name: input.name.trim(),
        kind: input.kind,
        address: input.address?.trim() || null,
        customer_name: input.customerName?.trim() || null,
        warranty_until: input.warrantyUntil || null,
        status: 'active',
      })
      .select(
        'id, organization_id, name, kind, status, address, customer_name, notes, warranty_until, created_at, updated_at, version',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法建立工地'))
    const site = mapSite(data)
    assertSameOrganization(actor.organizationId, site.organizationId)
    return site
  },

  async updateSiteDetails(
    actor: AppUser,
    siteId: string,
    input: { name: string; customerName: string; address: string },
  ): Promise<SiteProject> {
    if (!isBossLike(actor)) throw new AppError('僅管理員可編輯工地資料')
    const sid = requireUuid(siteId, '工地')
    const current = await this.getSite(sid, actor)
    if (!current) throw new AppError('找不到工地')
    assertSameOrganization(actor.organizationId, current.organizationId)
    const name = input.name.trim()
    if (!name) throw new AppError('請輸入工地名稱')
    const { data, error } = await sb()
      .from('sites')
      .update({
        name,
        customer_name: input.customerName.trim() || null,
        address: input.address.trim() || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', sid)
      .eq('organization_id', current.organizationId)
      .select('id, organization_id, name, kind, status, address, customer_name, notes, warranty_until, created_at, updated_at, version')
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法更新工地資料'))
    return mapSite(data)
  },

  async updateSiteWarranty(
    actor: AppUser,
    siteId: string,
    warrantyUntil: string | null,
  ): Promise<SiteProject> {
    assertPermission(permissionRoleOf(actor), PERMISSIONS.SITE_WRITE, {
      financeAuthorized: actor.financeAuthorized,
    })
    const sid = requireUuid(siteId, '工地')
    const { data, error } = await sb()
      .from('sites')
      .update({
        warranty_until: warrantyUntil || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', sid)
      .select(
        'id, organization_id, name, kind, status, address, customer_name, notes, warranty_until, created_at, updated_at, version',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法更新保固日期'))
    const site = mapSite(data)
    assertSameOrganization(actor.organizationId, site.organizationId)
    return site
  },

  async getSiteDeleteImpact(actor: AppUser, siteId: string) {
    const sid = requireUuid(siteId, '工地')
    const current = await this.getSite(sid, actor)
    if (!current) throw new AppError('找不到工地')
    const { count: photoCount, error: photoCountError } = await sb()
      .from('photo_uploads')
      .select('id', { count: 'exact', head: true })
      .neq('status', 'discarded')
      .neq('source', 'app-receipt')
      .not('storage_path', 'like', '%/receipt-%')
      .eq('site_id', sid)
    if (photoCountError || photoCount == null) {
      throw new AppError(toUserMessage(photoCountError, '無法確認案件照片數量'))
    }
    const expenses = (await this.listExpenseReports(actor)).filter(
      (e) => e.siteId === sid,
    )
    const receipts = (await this.listCashReceipts(actor)).filter(
      (r) => r.siteId === sid,
    )
    const quotes = (await this.listQuotations()).filter(
      (q) => q.projectId === sid && !q.deletedAt,
    )
    const { count: attendanceCount, error: attendanceError } = await sb()
      .from('attendance')
      .select('id', { count: 'exact', head: true })
      .eq('site_id', sid)
    if (attendanceError || attendanceCount == null) {
      throw new AppError(toUserMessage(attendanceError, '無法確認案件出勤紀錄'))
    }
    const { count: defectCount, error: defectError } = await sb()
      .from('site_defects')
      .select('id', { count: 'exact', head: true })
      .eq('site_id', sid)
    if (defectError || defectCount == null) {
      throw new AppError(toUserMessage(defectError, '無法確認案件缺失紀錄'))
    }
    return buildSiteDeleteImpact({
      siteId: sid,
      siteName: current.name,
      photoCount,
      pendingExpenseCount: expenses.filter((e) => e.status === 'pending_review')
        .length,
      confirmedExpenseCount: expenses.filter((e) => e.status === 'confirmed')
        .length,
      pendingReceiptCount: receipts.filter((r) => r.status === 'pending_confirm')
        .length,
      confirmedReceiptCount: receipts.filter((r) => r.status === 'confirmed')
        .length,
      attendanceCount,
      quoteCount: quotes.length,
      defectCount,
    })
  },

  async getSitePurgePreview(actor: AppUser, siteId: string, assertConnected: () => void) {
    assertFeature(actor, 'site_delete')
    const id = requireUuid(siteId, '工地')
    assertConnected()
    const manager = isBossLike(actor)
    const { data, error } = await sb().rpc(manager ? 'get_site_purge_inventory' : 'get_empty_site_delete_preview', { p_site_id: id })
    if (error) throw new AppError(toUserMessage(error, '無法取得刪除預覽'))
    assertConnected()
    const preview = parseSitePurgePreview(data, id)
    if (Boolean(preview.limited_scope) === manager) throw new AppError('案件刪除預覽權限不一致，請重新整理')
    return preview
  },

  async deleteSitePermanently(actor: AppUser, siteId: string, name: string, preview: SitePurgePreview, assertConnected: () => void) {
    assertFeature(actor, 'site_delete')
    const id = requireUuid(siteId, '工地')
    parseSitePurgePreview(preview, id)
    const manager = isBossLike(actor)
    if (Boolean(preview.limited_scope) === manager) throw new AppError('案件刪除預覽權限不一致，請重新整理')
    if (name !== preview.site_name) throw new AppError('工地名稱確認不符')
    assertConnected()
    const { data, error } = await sb().rpc(manager ? 'delete_site_permanently' : 'delete_empty_site_confirmed', {
      p_site_id: id, p_confirm_name: name, p_expected_inventory: preview,
    })
    if (error) throw new AppError(toUserMessage(error, '案件刪除未確認，請重新整理並人工核對'))
    // A received successful DB result is authoritative even if the network
    // went offline before Storage cleanup. Do not claim both stages succeeded.
    if (!data || data.site_id !== id || !Number.isSafeInteger(data.storage_pending) || data.storage_pending < 0) {
      throw new AppError('案件刪除結果未確認，請重新整理並人工核對')
    }
    return { siteId: id, storagePending: data.storage_pending as number }
  },

  async listPendingSitePurgeCleanups(actor: AppUser, assertConnected: () => void) {
    assertFeature(actor, 'site_delete')
    if (!isBossLike(actor)) throw new AppError('僅管理員可查閱待清除附件')
    assertConnected()
    const { data, error } = await sb().rpc('list_pending_site_purge_cleanups')
    if (error) throw new AppError(toUserMessage(error, '無法取得待清除附件'))
    assertConnected()
    return parsePendingSiteCleanups(data)
  },

  async deleteSite(actor: AppUser, siteId: string): Promise<void> {
    assertFeature(actor, 'site_delete')
    requireUuid(siteId, '工地')
    throw new AppError('請先取得新版案件刪除預覽並確認名稱')
  },

  async updateSiteStatus(
    actor: AppUser,
    siteId: string,
    status: SiteProject['status'],
  ): Promise<SiteProject> {
    if (!isBossLike(actor)) {
      throw new AppError('僅管理員可結案／重開工地')
    }
    assertPermission(permissionRoleOf(actor), PERMISSIONS.SITE_WRITE, {
      financeAuthorized: actor.financeAuthorized,
    })
    const sid = requireUuid(siteId, '工地')
    const current = await this.getSite(sid, actor)
    if (!current) throw new AppError('找不到工地')
    const next = assertSiteStatus(status)
    assertSiteStatusTransition({ from: current.status, to: next })
    const { data, error } = await sb()
      .from('sites')
      .update({
        status: next,
        updated_at: new Date().toISOString(),
      })
      .eq('id', sid)
      .select(
        'id, organization_id, name, kind, status, address, customer_name, notes, warranty_until, created_at, updated_at, version',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法更新工地狀態'))
    const site = mapSite(data)
    assertSameOrganization(actor.organizationId, site.organizationId)
    return site
  },

  async listSiteDefects(siteId: string): Promise<SiteDefect[]> {
    const sid = requireUuid(siteId, '工地')
    const { data, error } = await sb()
      .from('site_defects')
      .select(
        'id, organization_id, site_id, reported_by, title, detail, severity, status, fixed_at, fixed_note, reinspected_at, reinspect_note, closed_at, created_at',
      )
      .eq('site_id', sid)
      .order('created_at', { ascending: false })
    if (error) throw new AppError(toUserMessage(error, '無法載入缺失'))

    const rows = data ?? []
    const reporterIds = [...new Set(rows.map((r) => String(r.reported_by)))]
    const names = new Map<string, string>()
    if (reporterIds.length > 0) {
      const { data: profiles } = await sb()
        .from('profiles')
        .select('id, name')
        .in('id', reporterIds)
      for (const p of profiles ?? []) names.set(String(p.id), String(p.name))
    }

    return rows.map((row) => ({
      id: String(row.id),
      organizationId: String(row.organization_id),
      siteId: String(row.site_id),
      reportedBy: String(row.reported_by),
      reporterName: names.get(String(row.reported_by)),
      title: String(row.title),
      detail: String(row.detail ?? ''),
      severity: row.severity as SiteDefect['severity'],
      status: row.status as SiteDefect['status'],
      fixedAt: (row.fixed_at as string | null) ?? null,
      fixedNote: (row.fixed_note as string | null) ?? null,
      reinspectedAt: (row.reinspected_at as string | null) ?? null,
      reinspectNote: (row.reinspect_note as string | null) ?? null,
      closedAt: (row.closed_at as string | null) ?? null,
      createdAt: String(row.created_at),
    }))
  },

  async createSiteDefect(input: {
    siteId: string
    title: string
    detail?: string
    severity?: DefectSeverity
  }): Promise<SiteDefect> {
    const me = await this.getCurrentUser()
    if (!me) throw new AppError('尚未登入')
    const title = input.title.trim()
    if (!title) throw new AppError('請填寫缺失標題')
    const { data, error } = await sb()
      .from('site_defects')
      .insert({
        organization_id: me.organizationId,
        site_id: requireUuid(input.siteId, '工地'),
        reported_by: me.id,
        title,
        detail: input.detail?.trim() || '',
        severity: input.severity ?? 'normal',
        status: 'open',
      })
      .select(
        'id, organization_id, site_id, reported_by, title, detail, severity, status, fixed_at, fixed_note, reinspected_at, reinspect_note, closed_at, created_at',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法新增缺失'))
    return {
      id: String(data.id),
      organizationId: String(data.organization_id),
      siteId: String(data.site_id),
      reportedBy: String(data.reported_by),
      reporterName: me.name,
      title: String(data.title),
      detail: String(data.detail ?? ''),
      severity: data.severity as SiteDefect['severity'],
      status: data.status as SiteDefect['status'],
      createdAt: String(data.created_at),
    }
  },

  async advanceSiteDefect(
    actor: AppUser,
    input: { defectId: string; action: 'fix' | 'reinspect' | 'close'; note?: string },
  ): Promise<void> {
    const id = requireUuid(input.defectId, '缺失')
    const { data: current, error: loadError } = await sb()
      .from('site_defects')
      .select('id, organization_id, status, severity')
      .eq('id', id)
      .maybeSingle()
    if (loadError) throw new AppError(toUserMessage(loadError, '無法讀取缺失'))
    if (!current) throw new AppError('找不到缺失')
    assertSameOrganization(actor.organizationId, String(current.organization_id))

    const note = input.note?.trim() || ''
    const now = new Date().toISOString()
    let patch: Record<string, unknown> | null = null

    if (input.action === 'fix') {
      if (current.status !== 'open') throw new AppError('僅「待改善」可標記已改善')
      patch = {
        status: 'fixed',
        fixed_at: now,
        fixed_by: actor.id,
        fixed_note: note,
      }
    } else if (input.action === 'reinspect') {
      if (current.status !== 'fixed') throw new AppError('僅「已改善」可複驗')
      patch = {
        status: 'reinspected',
        reinspected_at: now,
        reinspected_by: actor.id,
        reinspect_note: note,
      }
    } else if (input.action === 'close') {
      if (current.status !== 'reinspected' && current.severity !== 'normal') {
        // safety must be reinspected before close
        throw new AppError('安全缺失須先完成複驗才能結案')
      }
      if (current.status === 'open') throw new AppError('請先完成改善')
      if (current.status === 'closed') throw new AppError('已結案')
      // normal: allow close from fixed or reinspected; safety: only reinspected (checked above for open)
      if (current.severity === 'safety' && current.status !== 'reinspected') {
        throw new AppError('安全缺失須先複驗再結案')
      }
      if (current.severity === 'normal' && !['fixed', 'reinspected'].includes(String(current.status))) {
        throw new AppError('請先標記改善')
      }
      patch = {
        status: 'closed',
        closed_at: now,
        closed_by: actor.id,
      }
    }

    if (!patch) throw new AppError('未知操作')
    const { error } = await sb().from('site_defects').update(patch).eq('id', id)
    if (error) throw new AppError(toUserMessage(error, '更新缺失失敗'))
  },
} satisfies ThisType<Pick<RepositoryContext, 'getCurrentUser' | 'getSite' | 'listAllowedSiteIds' | 'listCashReceipts' | 'listExpenseReports' | 'listQuotations' | 'orgHasSiteAssignments'>>
