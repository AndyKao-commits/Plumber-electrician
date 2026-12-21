import { uploadWebMedia, useR2Write } from '@/lib/siteMedia'
import { requireUuid } from '@/lib/ids'
import { safeNotify } from '@/lib/lineNotify'
import { assertSpendSettingsInput, defaultOrgSpendSettings, requiresBossReview, type OrgSpendSettings } from '@/domain/orgSpendSettings'
import { isBossLike, permissionRoleOf } from '@/domain/roleGroups'
import { assertBossCancelFinance, assertBossFinalize, assertCanCancelExpense, assertCanCancelReceipt, assertCanReviewExpense, assertExpenseItem, assertPositiveMoney } from '@/domain/fieldFinance'
import { assertAdvanceItem, assertCanCancelAdvance, assertCanSettleAdvances } from '@/domain/employeeAdvances'
import type { AppUser, ExpenseReport, EmployeeAdvance, CashReceiptReport } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { taipeiDateString } from '@/lib/time'
import { sb } from './client'
import type { RepositoryContext } from './context'

const CASH_RECEIPT_SELECT =
  'id, organization_id, site_id, site_name, location_text, quotation_id, received_on, site_sequence_no, amount, source_note, proof_photo_path, status, reported_by, reported_by_name, reported_at, confirmed_by, confirmed_at, confirm_note'

function mapCashReceiptRow(row: Record<string, unknown>): CashReceiptReport {
  const reportedAt = String(row.reported_at)
  const receivedRaw = (row.received_on as string | null) ?? null
  const receivedOn =
    receivedRaw && /^\d{4}-\d{2}-\d{2}/.test(receivedRaw)
      ? receivedRaw.slice(0, 10)
      : taipeiDateString(reportedAt)
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    siteId: row.site_id ? String(row.site_id) : null,
    siteName: row.site_name ? String(row.site_name) : '未指定工地',
    locationText: (row.location_text as string | null) ?? null,
    quotationId: row.quotation_id ? String(row.quotation_id) : null,
    receivedOn,
    siteSequenceNo:
      row.site_sequence_no == null ? null : Number(row.site_sequence_no),
    amount: Number(row.amount),
    sourceNote: (row.source_note as string | null) ?? null,
    proofPhotoPath: (row.proof_photo_path as string | null) ?? null,
    status: row.status as CashReceiptReport['status'],
    reportedBy: String(row.reported_by),
    reportedByName: String(row.reported_by_name),
    reportedAt,
    confirmedBy: (row.confirmed_by as string | null) ?? null,
    confirmedAt: (row.confirmed_at as string | null) ?? null,
    confirmNote: (row.confirm_note as string | null) ?? null,
  }
}

function mapEmployeeAdvance(row: Record<string, unknown>): EmployeeAdvance {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    employeeId: String(row.employee_id),
    employeeName: String(row.employee_name),
    siteId: row.site_id ? String(row.site_id) : null,
    siteName: row.site_name ? String(row.site_name) : '未指定工地',
    locationText: (row.location_text as string | null) ?? null,
    item: String(row.item),
    amount: Number(row.amount),
    note: (row.note as string | null) ?? null,
    receiptPhotoPath: (row.receipt_photo_path as string | null) ?? null,
    status: row.status as EmployeeAdvance['status'],
    reportedAt: String(row.reported_at),
    settledAt: (row.settled_at as string | null) ?? null,
    settledBy: (row.settled_by as string | null) ?? null,
    expenseReportId: (row.expense_report_id as string | null) ?? null,
  }
}

export const financeRepos = {
  async getOrgSpendSettings(actor: AppUser): Promise<OrgSpendSettings> {
    const { data, error } = await sb()
      .from('org_spend_settings')
      .select(
        'organization_id, report_review_threshold_ntd, updated_at, updated_by',
      )
      .eq('organization_id', actor.organizationId)
      .maybeSingle()
    if (error) {
      throw new AppError(toUserMessage(error, '無法讀取額度設定'))
    }
    if (!data) {
      return defaultOrgSpendSettings(actor.organizationId)
    }
    return {
      organizationId: String(data.organization_id),
      reportReviewThresholdNtd: Number(data.report_review_threshold_ntd),
      updatedAt: String(data.updated_at),
      updatedBy: (data.updated_by as string | null) ?? null,
    }
  },

  async updateOrgSpendSettings(
    actor: AppUser,
    input: {
      reportReviewThresholdNtd: number
    },
  ): Promise<OrgSpendSettings> {
    if (!isBossLike(actor)) {
      throw new AppError('僅管理員可設定額度')
    }
    const next = assertSpendSettingsInput(input)
    const payload = {
      organization_id: actor.organizationId,
      report_review_threshold_ntd: next.reportReviewThresholdNtd,
      updated_at: new Date().toISOString(),
      updated_by: actor.id,
    }
    const { data, error } = await sb()
      .from('org_spend_settings')
      .upsert(payload, { onConflict: 'organization_id' })
      .select(
        'organization_id, report_review_threshold_ntd, updated_at, updated_by',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法儲存額度設定'))
    const row: OrgSpendSettings = {
      organizationId: String(data.organization_id),
      reportReviewThresholdNtd: Number(data.report_review_threshold_ntd),
      updatedAt: String(data.updated_at),
      updatedBy: (data.updated_by as string | null) ?? null,
    }
    return row
  },

  async listExpenseReports(actor: AppUser): Promise<ExpenseReport[]> {
    let q = sb()
      .from('expense_reports')
      .select(
        'id, organization_id, site_id, site_name, location_text, item, expense_category_id, spent_on, amount, note, receipt_photo_path, status, reported_by, reported_by_name, reported_at, reviewed_by, reviewed_at, review_note',
      )
    if (!isBossLike(actor)) q = q.eq('reported_by', actor.id)
    const { data, error } = await q.order('reported_at', { ascending: false })
    if (error) throw new AppError(toUserMessage(error, '無法載入支出'))
    return (data ?? []).map((row) => ({
      id: String(row.id),
      organizationId: String(row.organization_id),
      siteId: row.site_id ? String(row.site_id) : null,
      siteName: row.site_name ? String(row.site_name) : '未指定工地',
      locationText: (row.location_text as string | null) ?? null,
      item: String(row.item),
      expenseCategoryId: row.expense_category_id ? String(row.expense_category_id) : null,
      spentOn: String(row.spent_on || taipeiDateString(String(row.reported_at))),
      amount: Number(row.amount),
      note: (row.note as string | null) ?? null,
      receiptPhotoPath: (row.receipt_photo_path as string | null) ?? null,
      status: row.status as ExpenseReport['status'],
      reportedBy: String(row.reported_by),
      reportedByName: String(row.reported_by_name),
      reportedAt: String(row.reported_at),
      reviewedBy: (row.reviewed_by as string | null) ?? null,
      reviewedAt: (row.reviewed_at as string | null) ?? null,
      reviewNote: (row.review_note as string | null) ?? null,
    }))
  },

  async uploadReceiptPhoto(input: {
    file: File
    assertConnected?: () => void
    siteId?: string | null
  }): Promise<string> {
    const me = await this.getCurrentUser()
    if (!me) throw new AppError('尚未登入')
    const siteId = input.siteId ? requireUuid(input.siteId, '工地') : null
    if (await useR2Write(sb())) {
      input.assertConnected?.()
      const data = await uploadWebMedia(sb(), input.file, 'receipt', siteId, 'unclassified')
      input.assertConnected?.()
      return String(data.storage_path)
    }
    const mime = input.file.type || 'image/jpeg'
    const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg'
    const path = `${me.organizationId}/${me.id}/receipt-${crypto.randomUUID()}.${ext}`
    input.assertConnected?.()
    const { error: uploadError } = await sb()
      .storage.from('site-photos')
      .upload(path, input.file, { contentType: mime, upsert: false })
    if (uploadError) {
      throw new AppError(toUserMessage(uploadError, '無法上傳收據照片'))
    }
    // Storage may already have accepted the file. Do not resume the metadata write
    // after a connection interruption; report the incomplete upload for manual review.
    try { input.assertConnected?.() } catch {
      throw new AppError('上傳期間網路中斷，附件可能已上傳但未建立紀錄，請聯絡管理員確認後再操作')
    }
    const { error: insertError } = await sb().from('photo_uploads').insert({
      organization_id: me.organizationId,
      uploaded_by: me.id,
      site_id: siteId,
      photo_type: 'unclassified',
      storage_path: path,
      content_type: mime,
      byte_size: input.file.size,
      source: 'app-receipt',
      status: siteId ? 'linked' : 'pending',
    })
    if (insertError) {
      const { error: cleanupError } = await sb().storage.from('site-photos').remove([path])
      if (cleanupError) throw new AppError('收據資料寫入失敗，且暫存檔清理失敗，請聯絡管理員')
      throw new AppError(toUserMessage(insertError, '收據資料寫入失敗，請重新上傳'))
    }
    return path
  },

  async createExpenseReport(
    actor: AppUser,
    input: {
      siteId?: string | null
      temporaryLocationId?: string | null
      item: string
      expenseCategoryId?: string | null
      spentOn?: string | null
      amount: number
      note?: string | null
      locationText?: string | null
      receiptPhotoPath?: string | null
      misc?: boolean
      assertConnected?: () => void
    },
  ): Promise<ExpenseReport> {
    input.assertConnected?.()
    let target: {
      siteId: string | null
      siteName: string | null
      locationText: string | null
      isMisc: boolean
    } = {
      siteId: null,
      siteName: null,
      locationText: input.locationText?.trim() || null,
      isMisc: true,
    }
    if (input.siteId?.trim()) {
      const siteId = requireUuid(input.siteId, '工地')
      const sites = await this.listSites(actor)
      const site = sites.find((s) => s.id === siteId)
      if (!site) throw new AppError('找不到工地／案件')
      target = { siteId: site.id, siteName: site.name, locationText: input.locationText?.trim() || null, isMisc: false }
    }
    const temporaryLocationId = input.temporaryLocationId?.trim()
      ? requireUuid(input.temporaryLocationId, '暫存地點')
      : null
    if (target.siteId && temporaryLocationId) {
      throw new AppError('正式工地與暫存地點只能擇一')
    }
    const amount = assertPositiveMoney(input.amount, '支出金額')
    const spentOn =
      (input.spentOn && /^\d{4}-\d{2}-\d{2}$/.test(input.spentOn)
        ? input.spentOn
        : null) || taipeiDateString()
    const expenseCategoryId = input.expenseCategoryId?.trim()
      ? requireUuid(input.expenseCategoryId, '支出分類')
      : null
    const settings = await this.getOrgSpendSettings(actor)
    const needsReview = requiresBossReview(
      amount,
      settings.reportReviewThresholdNtd,
    )
    const now = new Date().toISOString()
    input.assertConnected?.()
    const { data, error } = await sb()
      .from('expense_reports')
      .insert({
        site_id: target.siteId,
        site_name: target.siteName,
        temporary_location_id: temporaryLocationId,
        location_text: target.locationText,
        item: assertExpenseItem(input.item),
        expense_category_id: expenseCategoryId,
        spent_on: spentOn,
        amount,
        note: input.note?.trim() || null,
        receipt_photo_path: input.receiptPhotoPath?.trim() || null,
        status: needsReview ? 'pending_review' : 'confirmed',
        reported_by: actor.id,
        reported_by_name: actor.name,
        reviewed_by: needsReview ? null : actor.id,
        reviewed_at: needsReview ? null : now,
        review_note: needsReview
          ? null
          : `小額免審（門檻 NT$${settings.reportReviewThresholdNtd.toLocaleString()}）`,
      })
      .select(
        'id, organization_id, site_id, site_name, location_text, item, expense_category_id, spent_on, amount, note, receipt_photo_path, status, reported_by, reported_by_name, reported_at, reviewed_by, reviewed_at, review_note',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法建立支出'))
    const row = {
      id: String(data.id),
      organizationId: String(data.organization_id),
      siteId: data.site_id ? String(data.site_id) : null,
      siteName: data.site_name ? String(data.site_name) : '未指定工地',
      locationText: (data.location_text as string | null) ?? null,
      item: String(data.item),
      expenseCategoryId: data.expense_category_id ? String(data.expense_category_id) : null,
      spentOn: String(data.spent_on || taipeiDateString(String(data.reported_at))),
      amount: Number(data.amount),
      note: (data.note as string | null) ?? null,
      receiptPhotoPath: (data.receipt_photo_path as string | null) ?? null,
      status: data.status as ExpenseReport['status'],
      reportedBy: String(data.reported_by),
      reportedByName: String(data.reported_by_name),
      reportedAt: String(data.reported_at),
      reviewedBy: (data.reviewed_by as string | null) ?? null,
      reviewedAt: (data.reviewed_at as string | null) ?? null,
      reviewNote: (data.review_note as string | null) ?? null,
    }
    return row
  },

  async reviewExpenseReport(
    actor: AppUser,
    input: {
      id: string
      decision: 'confirm' | 'return' | 'cancel'
      note?: string | null
    },
  ): Promise<ExpenseReport> {
    const id = requireUuid(input.id, '支出')
    const current = (await this.listExpenseReports(actor)).find((e) => e.id === id)
    if (!current) throw new AppError('找不到支出回報')
    assertBossFinalize({
      actorRole: permissionRoleOf(actor),
      actorId: actor.id,
      reporterId: current.reportedBy,
    })
    assertCanReviewExpense(current.status)
    const status =
      input.decision === 'confirm'
        ? 'confirmed'
        : input.decision === 'return'
          ? 'returned'
          : 'cancelled'
    const { data, error } = await sb()
      .from('expense_reports')
      .update({
        status,
        reviewed_by: actor.id,
        reviewed_at: new Date().toISOString(),
        review_note: input.note?.trim() || null,
      })
      .eq('id', id)
      .eq('status', current.status)
      .select(
        'id, organization_id, site_id, site_name, item, amount, note, receipt_photo_path, status, reported_by, reported_by_name, reported_at, reviewed_by, reviewed_at, review_note',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法審核支出'))
    const row = {
      id: String(data.id),
      organizationId: String(data.organization_id),
      siteId: String(data.site_id),
      siteName: String(data.site_name),
      item: String(data.item),
      amount: Number(data.amount),
      note: (data.note as string | null) ?? null,
      receiptPhotoPath: (data.receipt_photo_path as string | null) ?? null,
      status: data.status as ExpenseReport['status'],
      reportedBy: String(data.reported_by),
      reportedByName: String(data.reported_by_name),
      reportedAt: String(data.reported_at),
      reviewedBy: (data.reviewed_by as string | null) ?? null,
      reviewedAt: (data.reviewed_at as string | null) ?? null,
      reviewNote: (data.review_note as string | null) ?? null,
    }
    if (input.decision === 'return' || input.decision === 'cancel') {
      const reason = input.note?.trim() || ''
      void safeNotify({
        recipientIds: [current.reportedBy],
        eventType:
          input.decision === 'return' ? 'expense.returned' : 'expense.cancelled',
        title:
          input.decision === 'return'
            ? `支出已退回修改：${current.item}`
            : `支出已取消（作廢）：${current.item}`,
        detail: `NT$${current.amount.toLocaleString()} · ${current.siteName}${reason ? ` · ${reason}` : ''}`,
        href: '/expenses',
        asTodo: input.decision === 'return',
      })
    }
    return row
  },

  async cancelExpenseReport(
    actor: AppUser,
    input: { id: string; note?: string | null },
  ): Promise<ExpenseReport> {
    assertBossCancelFinance(permissionRoleOf(actor))
    const id = requireUuid(input.id, '支出')
    const current = (await this.listExpenseReports(actor)).find((e) => e.id === id)
    if (!current) throw new AppError('找不到支出回報')
    assertCanCancelExpense(current.status)
    const note =
      input.note?.trim() ||
      (current.status === 'confirmed' ? '管理員刪除已確認支出' : '管理員刪除支出')
    const { data, error } = await sb()
      .from('expense_reports')
      .update({
        status: 'cancelled',
        reviewed_by: actor.id,
        reviewed_at: new Date().toISOString(),
        review_note: note,
      })
      .eq('id', id)
      .eq('status', current.status)
      .select(
        'id, organization_id, site_id, site_name, location_text, item, amount, note, receipt_photo_path, status, reported_by, reported_by_name, reported_at, reviewed_by, reviewed_at, review_note',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法刪除支出'))
    const row: ExpenseReport = {
      id: String(data.id),
      organizationId: String(data.organization_id),
      siteId: data.site_id ? String(data.site_id) : null,
      siteName: String(data.site_name),
      locationText: (data.location_text as string | null) ?? null,
      item: String(data.item),
      amount: Number(data.amount),
      note: (data.note as string | null) ?? null,
      receiptPhotoPath: (data.receipt_photo_path as string | null) ?? null,
      status: data.status as ExpenseReport['status'],
      reportedBy: String(data.reported_by),
      reportedByName: String(data.reported_by_name),
      reportedAt: String(data.reported_at),
      reviewedBy: (data.reviewed_by as string | null) ?? null,
      reviewedAt: (data.reviewed_at as string | null) ?? null,
      reviewNote: (data.review_note as string | null) ?? null,
    }
    void safeNotify({
      recipientIds: [current.reportedBy],
      eventType: 'expense.cancelled',
      title: `支出已取消（作廢）：${current.item}`,
      detail: `NT$${current.amount.toLocaleString()} · ${current.siteName} · ${note}`,
      href: '/expenses',
      asTodo: false,
    })
    return row
  },

  /** Permanently remove a cancelled expense (boss only). */
  async purgeExpenseReport(
    actor: AppUser,
    input: { id: string },
  ): Promise<void> {
    assertBossCancelFinance(permissionRoleOf(actor))
    const id = requireUuid(input.id, '支出')
    const current = (await this.listExpenseReports(actor)).find((e) => e.id === id)
    if (!current) throw new AppError('找不到支出回報')
    if (current.status !== 'cancelled') {
      throw new AppError('僅已取消（作廢）的支出可永久刪除')
    }
    const { error } = await sb().from('expense_reports').delete().eq('id', id).eq('status', 'cancelled').select('id').single()
    if (error) throw new AppError(toUserMessage(error, '無法永久刪除支出'))
  },

  async listEmployeeAdvances(actor: AppUser): Promise<EmployeeAdvance[]> {
    let q = sb()
      .from('employee_advances')
      .select(
        'id, organization_id, employee_id, employee_name, site_id, site_name, location_text, item, amount, note, receipt_photo_path, status, reported_at, settled_at, settled_by, expense_report_id',
      )
      .order('reported_at', { ascending: false })
      .limit(200)
    if (!isBossLike(actor)) {
      q = q.eq('employee_id', actor.id)
    }
    const { data, error } = await q
    if (error) throw new AppError(toUserMessage(error, '無法載入代墊'))
    return (data ?? []).map((row) => mapEmployeeAdvance(row))
  },

  async createEmployeeAdvance(
    actor: AppUser,
    input: {
      siteId?: string | null
      temporaryLocationId?: string | null
      item: string
      amount: number
      note?: string | null
      locationText?: string | null
      receiptPhotoPath?: string | null
      misc?: boolean
      assertConnected?: () => void
    },
  ): Promise<EmployeeAdvance> {
    input.assertConnected?.()
    let target: {
      siteId: string | null
      siteName: string | null
      locationText: string | null
    } = {
      siteId: null,
      siteName: null,
      locationText: input.locationText?.trim() || null,
    }
    if (input.siteId?.trim()) {
      const siteId = requireUuid(input.siteId, '工地')
      const sites = await this.listSites(actor)
      const site = sites.find((s) => s.id === siteId)
      if (!site) throw new AppError('找不到工地／案件')
      target = {
        siteId: site.id,
        siteName: site.name,
        locationText: input.locationText?.trim() || null,
      }
    }
    const temporaryLocationId = input.temporaryLocationId?.trim()
      ? requireUuid(input.temporaryLocationId, '暫存地點')
      : null
    if (target.siteId && temporaryLocationId) {
      throw new AppError('正式工地與暫存地點只能擇一')
    }
    const amount = assertPositiveMoney(input.amount, '代墊金額')
    input.assertConnected?.()
    const { data, error } = await sb()
      .from('employee_advances')
      .insert({
        employee_id: actor.id,
        employee_name: actor.name,
        site_id: target.siteId,
        site_name: target.siteName,
        temporary_location_id: temporaryLocationId,
        location_text: target.locationText,
        item: assertAdvanceItem(input.item),
        amount,
        note: input.note?.trim() || null,
        receipt_photo_path: input.receiptPhotoPath?.trim() || null,
        status: 'open',
      })
      .select(
        'id, organization_id, employee_id, employee_name, site_id, site_name, location_text, item, amount, note, receipt_photo_path, status, reported_at, settled_at, settled_by, expense_report_id',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法登記代墊'))
    const row = mapEmployeeAdvance(data)
    return row
  },

  async batchSettleEmployeeAdvances(
    actor: AppUser,
    input: { advanceIds: string[]; note?: string | null },
  ): Promise<{ expense: ExpenseReport; expenses: ExpenseReport[]; advances: EmployeeAdvance[] }> {
    assertCanSettleAdvances({ actorRole: permissionRoleOf(actor), selectedIds: input.advanceIds })
    const ids = input.advanceIds.map(id => requireUuid(id, '代墊'))
    const { data, error } = await sb().rpc('settle_employee_advances_atomic', {
      p_ids: ids, p_note: input.note?.trim() || null,
    })
    if (error) throw new AppError(toUserMessage(error, '無法核銷代墊'))
    const expenseIds = Array.isArray(data) ? data.map(String) : []
    const expenses = (await this.listExpenseReports(actor)).filter(e => expenseIds.includes(e.id))
    const advances = (await this.listEmployeeAdvances(actor)).filter(a => ids.includes(a.id))
    const expense = expenses[0]
    if (!expense || expenses.length !== ids.length || advances.length !== ids.length) throw new AppError('核銷已送出，請重新整理確認結果，勿重複提交')
    return { expense, expenses, advances }
  },

  async cancelEmployeeAdvance(
    actor: AppUser,
    input: { id: string; note?: string | null },
  ): Promise<EmployeeAdvance> {
    const id = requireUuid(input.id, '代墊')
    const current = (await this.listEmployeeAdvances(actor)).find(a => a.id === id)
    if (!current) throw new AppError('找不到代墊')
    assertCanCancelAdvance({ actorRole: permissionRoleOf(actor), status: current.status })
    const linked = current.expenseReportId
      ? (await this.listExpenseReports(actor)).find(e => e.id === current.expenseReportId)
      : undefined
    const { error } = await sb().rpc('cancel_employee_advance_atomic', {
      p_id: id, p_note: input.note?.trim() || null,
    })
    if (error) throw new AppError(toUserMessage(error, '無法取消代墊'))
    const row = (await this.listEmployeeAdvances(actor)).find(a => a.id === id)
    if (!row || row.status !== 'cancelled') throw new AppError('取消已送出，請重新整理確認')
    if (linked && linked.status !== 'cancelled' && current.status === 'settled') {
      void safeNotify({
        recipientIds: [linked.reportedBy], eventType: 'expense.cancelled',
        title: `支出已取消（作廢）：${linked.item}`,
        detail: `NT$${linked.amount.toLocaleString()} · ${linked.siteName} · 取消代墊核銷`,
        href: '/expenses', asTodo: false,
      })
    }
    return row
  },

  async listCashReceipts(actor: AppUser): Promise<CashReceiptReport[]> {
    let q = sb()
      .from('cash_receipt_reports')
      .select(CASH_RECEIPT_SELECT)
    if (!isBossLike(actor)) q = q.eq('reported_by', actor.id)
    const { data, error } = await q.order('reported_at', { ascending: false })
    if (error) throw new AppError(toUserMessage(error, '無法載入收款'))
    return (data ?? []).map((row) => mapCashReceiptRow(row))
  },

  async createCashReceipt(
    actor: AppUser,
    input: {
      siteId?: string | null
      temporaryLocationId?: string | null
      amount: number
      sourceNote?: string | null
      locationText?: string | null
      proofPhotoPath?: string | null
      misc?: boolean
      quotationId?: string | null
      receivedOn?: string | null
      assertConnected?: () => void
    },
  ): Promise<CashReceiptReport> {
    input.assertConnected?.()
    let target: {
      siteId: string | null
      siteName: string | null
      locationText: string | null
      isMisc: boolean
    } = {
      siteId: null,
      siteName: null,
      locationText: input.locationText?.trim() || null,
      isMisc: true,
    }
    if (input.siteId?.trim()) {
      const siteId = requireUuid(input.siteId, '工地')
      const sites = await this.listSites(actor)
      const site = sites.find((s) => s.id === siteId)
      if (!site) throw new AppError('找不到工地／案件')
      target = { siteId: site.id, siteName: site.name, locationText: input.locationText?.trim() || null, isMisc: false }
    }
    const temporaryLocationId = input.temporaryLocationId?.trim()
      ? requireUuid(input.temporaryLocationId, '暫存地點')
      : null
    if (target.siteId && temporaryLocationId) {
      throw new AppError('正式工地與暫存地點只能擇一')
    }
    let quotationId: string | null = null
    if (input.quotationId?.trim()) {
      quotationId = requireUuid(input.quotationId, '報價')
      const quotes = await this.listQuotations()
      const q = quotes.find((x) => x.id === quotationId)
      if (!q || q.deletedAt) throw new AppError('找不到報價')
      if (target.siteId && q.projectId && q.projectId !== target.siteId) {
        throw new AppError('報價不屬於此工地')
      }
    }
    const receivedOn =
      (input.receivedOn && /^\d{4}-\d{2}-\d{2}$/.test(input.receivedOn)
        ? input.receivedOn
        : null) || taipeiDateString()
    input.assertConnected?.()
    const { data, error } = await sb()
      .from('cash_receipt_reports')
      .insert({
        site_id: target.siteId,
        site_name: target.siteName,
        temporary_location_id: temporaryLocationId,
        location_text: target.locationText,
        quotation_id: quotationId,
        received_on: receivedOn,
        amount: assertPositiveMoney(input.amount, '收款金額'),
        source_note: input.sourceNote?.trim() || null,
        proof_photo_path: input.proofPhotoPath?.trim() || null,
        status: 'pending_confirm',
        reported_by: actor.id,
        reported_by_name: actor.name,
      })
      .select(CASH_RECEIPT_SELECT)
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法建立收款'))
    const row = mapCashReceiptRow(data)
    return row
  },

  async confirmCashReceipt(
    actor: AppUser,
    input: {
      id: string
      decision: 'confirm' | 'return' | 'cancel'
      note?: string | null
    },
  ): Promise<CashReceiptReport> {
    const id = requireUuid(input.id, '收款')
    if (!isBossLike(actor)) throw new AppError('僅管理員可確認收款')
    const { data, error } = await sb().rpc('review_cash_receipt_atomic', {
      p_id: id,
      p_decision: input.decision,
      p_note: input.note?.trim() || null,
    })
    if (error) throw new AppError(toUserMessage(error, '無法確認收款'))
    const row = mapCashReceiptRow(data)
    const current = row
    if (input.decision === 'return' || input.decision === 'cancel') {
      const reason = input.note?.trim() || ''
      void safeNotify({
        recipientIds: [current.reportedBy],
        eventType:
          input.decision === 'return' ? 'receipt.returned' : 'receipt.cancelled',
        title:
          input.decision === 'return'
            ? `收款已退回修改：NT$${current.amount.toLocaleString()}`
            : `收款已取消（作廢）：NT$${current.amount.toLocaleString()}`,
        detail: `${current.siteName}${current.sourceNote ? ` · ${current.sourceNote}` : ''}${reason ? ` · ${reason}` : ''}`,
        href: '/expenses',
        asTodo: input.decision === 'return',
      })
    }
    return row
  },

  async linkCashReceiptQuote(
    actor: AppUser,
    input: { id: string; quotationId: string | null },
  ): Promise<CashReceiptReport> {
    if (!isBossLike(actor)) throw new AppError('僅管理員可關聯報價')
    const id = requireUuid(input.id, '收款')
    const current = (await this.listCashReceipts(actor)).find((e) => e.id === id)
    if (!current) throw new AppError('找不到收款回報')
    let quotationId: string | null = null
    if (input.quotationId?.trim()) {
      quotationId = requireUuid(input.quotationId, '報價')
      const quotes = await this.listQuotations()
      const q = quotes.find((x) => x.id === quotationId)
      if (!q || q.deletedAt) throw new AppError('找不到報價')
      if (current.siteId && q.projectId && q.projectId !== current.siteId) {
        throw new AppError('報價不屬於此工地')
      }
    }
    const { data, error } = await sb()
      .from('cash_receipt_reports')
      .update({ quotation_id: quotationId })
      .eq('id', id)
      .eq('status', current.status)
      .select(CASH_RECEIPT_SELECT)
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法關聯報價'))
    const row = mapCashReceiptRow(data)
    return row
  },

  async cancelCashReceipt(
    actor: AppUser,
    input: { id: string; note?: string | null },
  ): Promise<CashReceiptReport> {
    assertBossCancelFinance(permissionRoleOf(actor))
    const id = requireUuid(input.id, '收款')
    const current = (await this.listCashReceipts(actor)).find((e) => e.id === id)
    if (!current) throw new AppError('找不到收款回報')
    assertCanCancelReceipt(current.status)
    const note =
      input.note?.trim() ||
      (current.status === 'confirmed' ? '管理員刪除已確認收款' : '管理員刪除收款')
    const { data, error } = await sb().rpc('review_cash_receipt_atomic', {
      p_id: id, p_decision: 'cancel', p_note: note,
    })
    if (error) throw new AppError(toUserMessage(error, '無法刪除收款'))
    const row = mapCashReceiptRow(data)
    void safeNotify({
      recipientIds: [current.reportedBy],
      eventType: 'receipt.cancelled',
      title: `收款已取消（作廢）：NT$${current.amount.toLocaleString()}`,
      detail: `${current.siteName}${current.sourceNote ? ` · ${current.sourceNote}` : ''} · ${note}`,
      href: '/expenses',
      asTodo: false,
    })
    return row
  },

  /** Permanently remove a cancelled receipt (boss only). */
  async purgeCashReceipt(
    actor: AppUser,
    input: { id: string },
  ): Promise<void> {
    assertBossCancelFinance(permissionRoleOf(actor))
    const id = requireUuid(input.id, '收款')
    const current = (await this.listCashReceipts(actor)).find((e) => e.id === id)
    if (!current) throw new AppError('找不到收款回報')
    if (current.status !== 'cancelled') {
      throw new AppError('僅已取消（作廢）的收款可永久刪除')
    }
    const { error } = await sb()
      .from('cash_receipt_reports')
      .delete()
      .eq('id', id)
      .eq('status', 'cancelled')
      .select('id')
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法永久刪除收款'))
  },
} satisfies ThisType<Pick<RepositoryContext, 'getCurrentUser' | 'getOrgSpendSettings' | 'listCashReceipts' | 'listEmployeeAdvances' | 'listExpenseReports' | 'listQuotations' | 'listSites'>>
