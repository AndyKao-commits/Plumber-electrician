import { assertCanExportQuote, assertCanMarkQuoteAccept, assertPermission, assertSameOrganization, PERMISSIONS } from '@/domain/permissions'
import { optionalUuid, requireUuid } from '@/lib/ids'
import { safeNotify } from '@/lib/lineNotify'
import { assertQuoteAssociation, assertQuoteDraftEditable, calcQuoteItemAmount } from '@/domain/rules'
import { permissionRoleOf } from '@/domain/roleGroups'
import { assertCanSoftDeleteQuoteCase, assertCanSoftDeleteQuoteVersion } from '@/domain/quoteDelete'
import { buildQuoteExportSnapshot, legacyStatusFromWorkflow, workflowFromLegacy } from '@/domain/quoteWorkflow'
import type { AppUser, Quotation, QuotationItem, QuotationItemKind, QuotationVersion, QuoteExportFormat, QuoteExportSnapshot, QuoteWorkflowStatus, TaxMode } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { sb } from './client'
import type { RepositoryContext } from './context'

const QUOTE_SELECT =
  'id, organization_id, project_id, title, status, workflow_status, quote_number, customer_name, customer_phone, site_address, tax_mode, tax_rate, amount_before_tax, discount, tax_amount, amount_after_tax, notes, construction_notes, payment_terms, valid_until, current_version, last_exported_at, frozen, created_at, updated_at, published_at, created_by, deleted_at, deleted_by, delete_reason'

function mapQuotationRow(row: Record<string, unknown>): Quotation {
  const status = row.status as Quotation['status']
  const workflowStatus = workflowFromLegacy(
    status,
    row.workflow_status as string | null,
  )
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    projectId: (row.project_id as string | null) ?? null,
    title: String(row.title),
    status,
    workflowStatus,
    quoteNumber:
      String(row.quote_number || '') ||
      `Q-${String(row.id).replace(/-/g, '').slice(0, 8).toUpperCase()}`,
    customerName: String(row.customer_name || ''),
    customerPhone: (row.customer_phone as string | null) ?? null,
    siteAddress: String(row.site_address || ''),
    taxMode: row.tax_mode as TaxMode,
    taxRate: Number(row.tax_rate),
    amountBeforeTax: Number(row.amount_before_tax),
    discount: Number(row.discount ?? 0) || 0,
    taxAmount: Number(row.tax_amount),
    amountAfterTax: Number(row.amount_after_tax),
    notes: (row.notes as string | null) ?? null,
    constructionNotes: (row.construction_notes as string | null) ?? null,
    paymentTerms: (row.payment_terms as string | null) ?? '依約定',
    validUntil: (row.valid_until as string | null) ?? null,
    currentVersion: Number(row.current_version ?? 0) || 0,
    lastExportedAt: (row.last_exported_at as string | null) ?? null,
    frozen: Boolean(row.frozen),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at || row.created_at),
    publishedAt: (row.published_at as string | null) ?? null,
    createdBy: String(row.created_by ?? ''),
    deletedAt: (row.deleted_at as string | null) ?? null,
    deletedBy: (row.deleted_by as string | null) ?? null,
    deleteReason: (row.delete_reason as string | null) ?? null,
  }
}

export const quotesRepos = {
  async listQuotations(): Promise<Quotation[]> {
    const { data, error } = await sb()
      .from('quotations')
      .select(QUOTE_SELECT)
      .is('deleted_at', null)
      .order('updated_at', { ascending: false })
    if (error) throw new AppError(toUserMessage(error, '無法載入報價'))
    return (data ?? []).map((row) =>
      mapQuotationRow(row as Record<string, unknown>),
    )
  },

  async getQuotation(quoteId: string): Promise<Quotation> {
    const qid = requireUuid(quoteId, '報價')
    const { data, error } = await sb()
      .from('quotations')
      .select(QUOTE_SELECT)
      .eq('id', qid)
      .is('deleted_at', null)
      .maybeSingle()
    if (error) throw new AppError(toUserMessage(error, '無法讀取報價'))
    if (!data) throw new AppError('找不到報價')
    return mapQuotationRow(data as Record<string, unknown>)
  },

  async createQuotation(
    actor: AppUser,
    input: {
      title: string
      projectId?: string | null
      taxMode: TaxMode
      customerName?: string
      siteAddress?: string
      paymentTerms?: string
      validUntil?: string | null
      notes?: string
      discount?: number
    },
  ): Promise<Quotation> {
    assertPermission(permissionRoleOf(actor), PERMISSIONS.QUOTE_CREATE, {
      financeAuthorized: actor.financeAuthorized,
    })
    const projectId = optionalUuid(input.projectId, '工程')
    assertQuoteAssociation({ projectId })
    if (!input.taxMode) throw new AppError('建立報價必須選擇稅務模式（REV-03）')
    const taxRate = input.taxMode === 'zero' ? 0 : 0.05
    const quoteNumber = `Q-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`

    const { data, error } = await sb()
      .from('quotations')
      .insert({
        project_id: projectId,
        title: input.title.trim(),
        status: 'draft',
        workflow_status: 'editing',
        quote_number: quoteNumber,
        customer_name: (input.customerName || '').trim(),
        site_address: (input.siteAddress || '').trim(),
        tax_mode: input.taxMode,
        tax_rate: taxRate,
        amount_before_tax: 0,
        discount: Number(input.discount ?? 0) || 0,
        tax_amount: 0,
        amount_after_tax: 0,
        notes: input.notes ?? null,
        payment_terms: input.paymentTerms ?? '依約定',
        valid_until: input.validUntil ?? null,
        current_version: 0,
        frozen: false,
        created_by: actor.id,
      })
      .select(QUOTE_SELECT)
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法建立報價'))
    const quote = mapQuotationRow(data as Record<string, unknown>)
    assertSameOrganization(actor.organizationId, quote.organizationId)
    return quote
  },

  async updateQuotationMeta(
    actor: AppUser,
    quoteId: string,
    patch: Partial<{
      title: string
      customerName: string
      siteAddress: string
      taxMode: TaxMode
      discount: number
      notes: string | null
      paymentTerms: string | null
      validUntil: string | null
    }>,
  ): Promise<Quotation> {
    assertPermission(permissionRoleOf(actor), PERMISSIONS.QUOTE_CREATE, {
      financeAuthorized: actor.financeAuthorized,
    })
    const current = await this.getQuotation(quoteId)
    assertSameOrganization(actor.organizationId, current.organizationId)
    assertQuoteDraftEditable({ workflowStatus: current.workflowStatus })
    const nextWs =
      current.workflowStatus === 'exported' ||
      current.workflowStatus === 'sent_to_customer'
        ? 'editing'
        : current.workflowStatus
    const { data, error } = await sb()
      .from('quotations')
      .update({
        title: patch.title ?? current.title,
        customer_name: patch.customerName ?? current.customerName,
        site_address: patch.siteAddress ?? current.siteAddress,
        tax_mode: patch.taxMode ?? current.taxMode,
        discount: patch.discount ?? current.discount,
        notes: patch.notes === undefined ? current.notes : patch.notes,
        payment_terms:
          patch.paymentTerms === undefined
            ? current.paymentTerms
            : patch.paymentTerms,
        valid_until:
          patch.validUntil === undefined ? current.validUntil : patch.validUntil,
        workflow_status: nextWs,
        status: legacyStatusFromWorkflow(nextWs),
      })
      .eq('id', quoteId)
      .select(QUOTE_SELECT)
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法更新報價'))
    return mapQuotationRow(data as Record<string, unknown>)
  },

  /** Export creates immutable version snapshot (primary formal action). */
  async exportQuotationVersion(
    actor: AppUser,
    quoteId: string,
    format: QuoteExportFormat = 'snapshot',
  ): Promise<{ quote: Quotation; version: QuotationVersion }> {
    assertCanExportQuote(permissionRoleOf(actor))
    const qid = requireUuid(quoteId, '報價')
    const current = await this.getQuotation(qid)
    assertSameOrganization(actor.organizationId, current.organizationId)
    if (current.workflowStatus === 'cancelled') {
      throw new AppError('已取消報價不可匯出')
    }
    const items = await this.listQuotationItems(qid)
    const versionNo = current.currentVersion + 1
    const snapshot = buildQuoteExportSnapshot({
      quote: current,
      items,
      versionNo,
    })
    const { data: ver, error: verErr } = await sb()
      .from('quotation_versions')
      .insert({
        quotation_id: qid,
        version_no: versionNo,
        quote_number: current.quoteNumber,
        snapshot,
        exported_by: actor.id,
        export_format: format,
      })
      .select(
        'id, organization_id, quotation_id, version_no, quote_number, snapshot, exported_at, exported_by, export_format',
      )
      .single()
    if (verErr) throw new AppError(toUserMessage(verErr, '無法建立匯出版本'))

    const { data, error } = await sb()
      .from('quotations')
      .update({
        current_version: versionNo,
        last_exported_at: ver.exported_at,
        workflow_status: 'exported',
        status: 'published',
        published_at: ver.exported_at,
      })
      .eq('id', qid)
      .select(QUOTE_SELECT)
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法更新報價狀態'))

    const quote = mapQuotationRow(data as Record<string, unknown>)
    const version: QuotationVersion = {
      id: String(ver.id),
      organizationId: String(ver.organization_id),
      quotationId: String(ver.quotation_id),
      versionNo: Number(ver.version_no),
      quoteNumber: String(ver.quote_number),
      snapshot: ver.snapshot as QuoteExportSnapshot,
      exportedAt: String(ver.exported_at),
      exportedBy: (ver.exported_by as string | null) ?? null,
      exportFormat: ver.export_format as QuoteExportFormat,
    }
    if (quote.createdBy) {
      void safeNotify({
        recipientIds: [quote.createdBy],
        eventType: 'quote.published',
        title: `報價已匯出：${quote.title}`,
        detail: `${quote.quoteNumber} v${versionNo} · NT$${quote.amountAfterTax.toLocaleString()}`,
        href: `/quotes/${quote.id}`,
        asTodo: false,
      })
    }
    return { quote, version }
  },

  /** @deprecated Prefer exportQuotationVersion */
  async publishQuotation(actor: AppUser, quoteId: string): Promise<Quotation> {
    return (await this.exportQuotationVersion(actor, quoteId, 'snapshot')).quote
  },

  async setQuoteWorkflowStatus(
    actor: AppUser,
    quoteId: string,
    workflowStatus: QuoteWorkflowStatus,
  ): Promise<Quotation> {
    if (
      workflowStatus === 'accepted' ||
      workflowStatus === 'rejected' ||
      workflowStatus === 'sent_to_customer'
    ) {
      assertCanMarkQuoteAccept(permissionRoleOf(actor))
    }
    const current = await this.getQuotation(quoteId)
    assertSameOrganization(actor.organizationId, current.organizationId)
    if (
      workflowStatus === 'accepted' &&
      current.workflowStatus !== 'exported' &&
      current.workflowStatus !== 'sent_to_customer' &&
      current.workflowStatus !== 'rejected'
    ) {
      throw new AppError('請先匯出或提供客戶後再標記接受')
    }
    const { data, error } = await sb()
      .from('quotations')
      .update({
        workflow_status: workflowStatus,
        status: legacyStatusFromWorkflow(workflowStatus),
      })
      .eq('id', quoteId)
      .select(QUOTE_SELECT)
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法更新狀態'))
    return mapQuotationRow(data as Record<string, unknown>)
  },

  async listQuotationVersions(quotationId: string): Promise<QuotationVersion[]> {
    const qid = requireUuid(quotationId, '報價')
    const { data, error } = await sb()
      .from('quotation_versions')
      .select(
        'id, organization_id, quotation_id, version_no, quote_number, snapshot, exported_at, exported_by, export_format, deleted_at, deleted_by, delete_reason',
      )
      .eq('quotation_id', qid)
      .is('deleted_at', null)
      .order('version_no', { ascending: false })
    if (error) throw new AppError(toUserMessage(error, '無法載入版本'))
    return (data ?? []).map((row) => ({
      id: String(row.id),
      organizationId: String(row.organization_id),
      quotationId: String(row.quotation_id),
      versionNo: Number(row.version_no),
      quoteNumber: String(row.quote_number),
      snapshot: row.snapshot as QuoteExportSnapshot,
      exportedAt: String(row.exported_at),
      exportedBy: (row.exported_by as string | null) ?? null,
      exportFormat: row.export_format as QuoteExportFormat,
      deletedAt: (row.deleted_at as string | null) ?? null,
      deletedBy: (row.deleted_by as string | null) ?? null,
      deleteReason: (row.delete_reason as string | null) ?? null,
    }))
  },

  async softDeleteQuotationVersion(
    actor: AppUser,
    versionId: string,
    reason?: string,
  ): Promise<void> {
    const vid = requireUuid(versionId, '報價版本')
    const { data: ver, error: loadError } = await sb()
      .from('quotation_versions')
      .select(
        'id, organization_id, quotation_id, version_no, deleted_at',
      )
      .eq('id', vid)
      .maybeSingle()
    if (loadError) throw new AppError(toUserMessage(loadError, '無法讀取版本'))
    if (!ver) throw new AppError('找不到版本')
    assertSameOrganization(actor.organizationId, String(ver.organization_id))
    const quote = await this.getQuotation(String(ver.quotation_id))
    assertCanSoftDeleteQuoteVersion(permissionRoleOf(actor), quote, {
      versionNo: Number(ver.version_no),
      deletedAt: (ver.deleted_at as string | null) ?? null,
    })
    const { error } = await sb()
      .from('quotation_versions')
      .update({
        deleted_at: new Date().toISOString(),
        deleted_by: actor.id,
        delete_reason: reason?.trim() || '使用者刪除歷史版本',
      })
      .eq('id', vid)
      .is('deleted_at', null)
    if (error) throw new AppError(toUserMessage(error, '刪除版本失敗'))
  },

  async softDeleteQuotation(
    actor: AppUser,
    quoteId: string,
    reason?: string,
  ): Promise<void> {
    const quote = await this.getQuotation(quoteId)
    assertSameOrganization(actor.organizationId, quote.organizationId)
    assertCanSoftDeleteQuoteCase(permissionRoleOf(actor), quote)
    const now = new Date().toISOString()
    const { error } = await sb()
      .from('quotations')
      .update({
        deleted_at: now,
        deleted_by: actor.id,
        delete_reason: reason?.trim() || '使用者刪除報價案件',
      })
      .eq('id', quoteId)
      .is('deleted_at', null)
    if (error) throw new AppError(toUserMessage(error, '刪除案件失敗'))
    // Hide versions with soft-delete (audit retained)
    await sb()
      .from('quotation_versions')
      .update({
        deleted_at: now,
        deleted_by: actor.id,
        delete_reason: '隨案件刪除而隱藏',
      })
      .eq('quotation_id', quoteId)
      .is('deleted_at', null)
  },

  async listQuotationItems(quotationId: string): Promise<QuotationItem[]> {
    const qid = requireUuid(quotationId, '報價')
    const { data, error } = await sb()
      .from('quotation_items')
      .select(
        'id, organization_id, quotation_id, line_no, kind, description, qty, unit, unit_price, amount, created_at, updated_at',
      )
      .eq('quotation_id', qid)
      .order('line_no', { ascending: true })
    if (error) throw new AppError(toUserMessage(error, '無法載入報價細項'))
    return (data ?? []).map((row) => ({
      id: String(row.id),
      organizationId: String(row.organization_id),
      quotationId: String(row.quotation_id),
      lineNo: Number(row.line_no),
      kind: row.kind as QuotationItemKind,
      description: String(row.description),
      qty: Number(row.qty),
      unit: String(row.unit),
      unitPrice: Number(row.unit_price),
      amount: Number(row.amount),
      createdAt: String(row.created_at),
      updatedAt: row.updated_at ? String(row.updated_at) : undefined,
    }))
  },

  async addQuotationItem(
    actor: AppUser,
    input: {
      quotationId: string
      kind: QuotationItemKind
      description: string
      qty: number
      unit?: string
      unitPrice: number
    },
  ): Promise<QuotationItem> {
    assertPermission(permissionRoleOf(actor), PERMISSIONS.QUOTE_CREATE, {
      financeAuthorized: actor.financeAuthorized,
    })
    const qid = requireUuid(input.quotationId, '報價')
    const quote = await this.getQuotation(qid)
    assertSameOrganization(actor.organizationId, quote.organizationId)
    assertQuoteDraftEditable({ workflowStatus: quote.workflowStatus })

    const description = input.description.trim()
    if (!description) throw new AppError('請填寫細項說明')
    const amount = calcQuoteItemAmount({
      qty: input.qty,
      unitPrice: input.unitPrice,
    })

    const { data: existing, error: lineError } = await sb()
      .from('quotation_items')
      .select('line_no')
      .eq('quotation_id', qid)
      .order('line_no', { ascending: false })
      .limit(1)
    if (lineError) throw new AppError(toUserMessage(lineError, '無法讀取細項'))
    const lineNo = Number(existing?.[0]?.line_no ?? 0) + 1

    const { data, error } = await sb()
      .from('quotation_items')
      .insert({
        quotation_id: qid,
        line_no: lineNo,
        kind: input.kind,
        description,
        qty: input.qty,
        unit: (input.unit || '式').trim() || '式',
        unit_price: input.unitPrice,
        amount,
      })
      .select(
        'id, organization_id, quotation_id, line_no, kind, description, qty, unit, unit_price, amount, created_at, updated_at',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法新增報價細項'))
    if (
      quote.workflowStatus === 'exported' ||
      quote.workflowStatus === 'sent_to_customer'
    ) {
      await sb()
        .from('quotations')
        .update({
          workflow_status: 'editing',
          status: 'draft',
        })
        .eq('id', qid)
    }
    return {
      id: String(data.id),
      organizationId: String(data.organization_id),
      quotationId: String(data.quotation_id),
      lineNo: Number(data.line_no),
      kind: data.kind as QuotationItemKind,
      description: String(data.description),
      qty: Number(data.qty),
      unit: String(data.unit),
      unitPrice: Number(data.unit_price),
      amount: Number(data.amount),
      createdAt: String(data.created_at),
      updatedAt: data.updated_at ? String(data.updated_at) : undefined,
    }
  },

  async updateQuotationItem(
    actor: AppUser,
    itemId: string,
    patch: Partial<{
      kind: QuotationItemKind
      description: string
      qty: number
      unit: string
      unitPrice: number
    }>,
  ): Promise<QuotationItem> {
    assertPermission(permissionRoleOf(actor), PERMISSIONS.QUOTE_CREATE, {
      financeAuthorized: actor.financeAuthorized,
    })
    const iid = requireUuid(itemId, '報價細項')
    const { data: item, error: loadError } = await sb()
      .from('quotation_items')
      .select(
        'id, organization_id, quotation_id, kind, description, qty, unit, unit_price',
      )
      .eq('id', iid)
      .maybeSingle()
    if (loadError) throw new AppError(toUserMessage(loadError, '無法讀取細項'))
    if (!item) throw new AppError('找不到細項')
    assertSameOrganization(actor.organizationId, String(item.organization_id))
    const quote = await this.getQuotation(String(item.quotation_id))
    assertQuoteDraftEditable({ workflowStatus: quote.workflowStatus })
    const qty = patch.qty ?? Number(item.qty)
    const unitPrice = patch.unitPrice ?? Number(item.unit_price)
    const amount = calcQuoteItemAmount({ qty, unitPrice })
    const { data, error } = await sb()
      .from('quotation_items')
      .update({
        kind: patch.kind ?? item.kind,
        description: (patch.description ?? String(item.description)).trim(),
        qty,
        unit: patch.unit ?? String(item.unit),
        unit_price: unitPrice,
        amount,
        updated_at: new Date().toISOString(),
      })
      .eq('id', iid)
      .select(
        'id, organization_id, quotation_id, line_no, kind, description, qty, unit, unit_price, amount, created_at, updated_at',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法更新細項'))
    return {
      id: String(data.id),
      organizationId: String(data.organization_id),
      quotationId: String(data.quotation_id),
      lineNo: Number(data.line_no),
      kind: data.kind as QuotationItemKind,
      description: String(data.description),
      qty: Number(data.qty),
      unit: String(data.unit),
      unitPrice: Number(data.unit_price),
      amount: Number(data.amount),
      createdAt: String(data.created_at),
      updatedAt: data.updated_at ? String(data.updated_at) : undefined,
    }
  },

  async removeQuotationItem(actor: AppUser, itemId: string): Promise<void> {
    assertPermission(permissionRoleOf(actor), PERMISSIONS.QUOTE_CREATE, {
      financeAuthorized: actor.financeAuthorized,
    })
    const iid = requireUuid(itemId, '報價細項')
    const { data: item, error: loadError } = await sb()
      .from('quotation_items')
      .select('id, organization_id, quotation_id')
      .eq('id', iid)
      .maybeSingle()
    if (loadError) throw new AppError(toUserMessage(loadError, '無法讀取細項'))
    if (!item) throw new AppError('找不到細項')
    assertSameOrganization(actor.organizationId, String(item.organization_id))
    const quote = await this.getQuotation(String(item.quotation_id))
    assertQuoteDraftEditable({ workflowStatus: quote.workflowStatus })
    const { error } = await sb().from('quotation_items').delete().eq('id', iid)
    if (error) throw new AppError(toUserMessage(error, '無法刪除報價細項'))
  },

  async reorderQuotationItems(
    actor: AppUser,
    quotationId: string,
    orderedIds: string[],
  ): Promise<void> {
    assertPermission(permissionRoleOf(actor), PERMISSIONS.QUOTE_CREATE, {
      financeAuthorized: actor.financeAuthorized,
    })
    const quote = await this.getQuotation(quotationId)
    assertSameOrganization(actor.organizationId, quote.organizationId)
    assertQuoteDraftEditable({ workflowStatus: quote.workflowStatus })
    for (let i = 0; i < orderedIds.length; i++) {
      const { error } = await sb()
        .from('quotation_items')
        .update({ line_no: i + 1, updated_at: new Date().toISOString() })
        .eq('id', orderedIds[i])
        .eq('quotation_id', quotationId)
      if (error) throw new AppError(toUserMessage(error, '無法排序細項'))
    }
  },
} satisfies ThisType<Pick<RepositoryContext, 'exportQuotationVersion' | 'getQuotation' | 'listQuotationItems'>>
