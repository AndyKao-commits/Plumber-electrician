import { assertSameOrganization } from '@/domain/permissions'
import { requireUuid } from '@/lib/ids'
import { isBossLike, permissionRoleOf } from '@/domain/roleGroups'
import { sumIssuedBillingAmount } from '@/domain/billing'
import { assertAdvanceApplicationFits, assertAllocationFits, assertCanManagePayments, billingDocumentOpenAmount, canRecordPaymentForQuote, sumAllocations } from '@/domain/payments'
import { assertCanManageRefunds, assertCreditNoteFits, assertRefundFits, canIssueCreditOrRefund, refundsOnPayment, sumIssuedCredits } from '@/domain/refunds'
import { assertCanRecordOperatingCost, assertOperatingCostAmount } from '@/domain/financeSummary'
import type { AdvanceApplication, AppUser, CustomerAdvance, CaseOperatingCost, CustomerCreditNote, CustomerPayment, ReceiptPaymentLink, CustomerRefund, OperatingCostKind, PaymentAllocation, PaymentMethod } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { sb } from './client'
import type { RepositoryContext } from './context'

function mapCustomerPaymentRow(row: Record<string, unknown>): CustomerPayment {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    quotationId: String(row.quotation_id),
    paymentNumber: String(row.payment_number),
    amount: Number(row.amount),
    method: row.method as PaymentMethod,
    status: row.status as CustomerPayment['status'],
    receivedAt: String(row.received_at),
    notes: (row.notes as string | null) ?? null,
    createdAt: String(row.created_at),
    createdBy: String(row.created_by ?? ''),
  }
}

function mapPaymentAllocationRow(
  row: Record<string, unknown>,
): PaymentAllocation {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    paymentId: String(row.payment_id),
    billingDocumentId: String(row.billing_document_id),
    amount: Number(row.amount),
    createdAt: String(row.created_at),
    createdBy: String(row.created_by ?? ''),
  }
}

function mapCustomerAdvanceRow(row: Record<string, unknown>): CustomerAdvance {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    quotationId: String(row.quotation_id),
    advanceNumber: String(row.advance_number),
    amount: Number(row.amount),
    remainingAmount: Number(row.remaining_amount),
    status: row.status as CustomerAdvance['status'],
    receivedAt: String(row.received_at),
    notes: (row.notes as string | null) ?? null,
    createdAt: String(row.created_at),
    createdBy: String(row.created_by ?? ''),
  }
}

function mapAdvanceApplicationRow(
  row: Record<string, unknown>,
): AdvanceApplication {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    advanceId: String(row.advance_id),
    billingDocumentId: String(row.billing_document_id),
    amount: Number(row.amount),
    createdAt: String(row.created_at),
    createdBy: String(row.created_by ?? ''),
  }
}

function mapCustomerCreditNoteRow(
  row: Record<string, unknown>,
): CustomerCreditNote {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    quotationId: String(row.quotation_id),
    billingDocumentId: (row.billing_document_id as string | null) ?? null,
    creditNumber: String(row.credit_number),
    amount: Number(row.amount),
    reason: String(row.reason),
    status: row.status as CustomerCreditNote['status'],
    issuedAt: String(row.issued_at),
    createdAt: String(row.created_at),
    createdBy: String(row.created_by ?? ''),
  }
}

function mapCustomerRefundRow(row: Record<string, unknown>): CustomerRefund {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    quotationId: String(row.quotation_id),
    paymentId: String(row.payment_id),
    refundNumber: String(row.refund_number),
    amount: Number(row.amount),
    method: row.method as PaymentMethod,
    status: row.status as CustomerRefund['status'],
    reason: String(row.reason),
    refundedAt: String(row.refunded_at),
    createdAt: String(row.created_at),
    createdBy: String(row.created_by ?? ''),
  }
}

function mapCaseOperatingCostRow(
  row: Record<string, unknown>,
): CaseOperatingCost {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    quotationId: String(row.quotation_id),
    kind: row.kind as OperatingCostKind,
    description: String(row.description),
    amount: Number(row.amount),
    status: row.status as CaseOperatingCost['status'],
    warrantyFree: Boolean(row.warranty_free),
    confirmedAt: String(row.confirmed_at),
    createdAt: String(row.created_at),
    createdBy: String(row.created_by ?? ''),
  }
}

export const paymentsRepos = {
  async listReceiptPaymentLinks(actor: AppUser): Promise<ReceiptPaymentLink[]> {
    if (!isBossLike(actor)) return []
    const { data, error } = await sb()
      .from('receipt_payment_links')
      .select('receipt_id, payment_id, organization_id, linked_by, linked_at')
      .eq('organization_id', actor.organizationId)
    if (error) throw new AppError(toUserMessage(error, '無法載入收款帳務關聯'))
    return (data ?? []).map((row) => ({
      receiptId: String(row.receipt_id),
      paymentId: String(row.payment_id),
      organizationId: String(row.organization_id),
      linkedBy: String(row.linked_by),
      linkedAt: String(row.linked_at),
    }))
  },

  async linkReceiptPayment(
    actor: AppUser,
    input: { receiptId: string; paymentId?: string | null; method?: PaymentMethod },
  ): Promise<ReceiptPaymentLink> {
    if (!isBossLike(actor)) throw new AppError('僅管理員可整合收款')
    const { data, error } = await sb().rpc('link_receipt_payment', {
      p_receipt: requireUuid(input.receiptId, '現場收款'),
      p_payment: input.paymentId ? requireUuid(input.paymentId, '帳務收款') : null,
      p_method: input.method ?? 'other',
    })
    if (error || !data) throw new AppError(toUserMessage(error, '無法建立收款帳務關聯'))
    return {
      receiptId: String(data.receipt_id),
      paymentId: String(data.payment_id),
      organizationId: String(data.organization_id),
      linkedBy: String(data.linked_by),
      linkedAt: String(data.linked_at),
    }
  },

  async voidLinkedReceiptPayment(
    actor: AppUser,
    receiptId: string,
    reason: string,
  ): Promise<void> {
    if (!isBossLike(actor)) throw new AppError('僅管理員可作廢關聯收款')
    if (!reason.trim()) throw new AppError('請填寫作廢原因')
    const { error } = await sb().rpc('void_linked_receipt_payment', {
      p_receipt: requireUuid(receiptId, '現場收款'),
      p_reason: reason.trim(),
    })
    if (error) throw new AppError(toUserMessage(error, '無法作廢關聯收款'))
  },

  async listCustomerPayments(quotationId: string): Promise<CustomerPayment[]> {
    const qid = requireUuid(quotationId, '報價')
    const { data, error } = await sb()
      .from('customer_payments')
      .select(
        'id, organization_id, quotation_id, payment_number, amount, method, status, received_at, notes, created_at, created_by',
      )
      .eq('quotation_id', qid)
      .order('received_at', { ascending: false })
    if (error) throw new AppError(toUserMessage(error, '無法載入收款'))
    return (data ?? []).map((row) => mapCustomerPaymentRow(row as Record<string, unknown>))
  },

  async listPaymentAllocations(filters: {
    paymentId?: string
    billingDocumentId?: string
    quotationId?: string
  }): Promise<PaymentAllocation[]> {
    let q = sb()
      .from('payment_allocations')
      .select(
        'id, organization_id, payment_id, billing_document_id, amount, created_at, created_by',
      )
    if (filters.paymentId) q = q.eq('payment_id', requireUuid(filters.paymentId, '收款'))
    if (filters.billingDocumentId) {
      q = q.eq(
        'billing_document_id',
        requireUuid(filters.billingDocumentId, '請款單'),
      )
    }
    const { data, error } = await q
    if (error) throw new AppError(toUserMessage(error, '無法載入收款分配'))
    let rows = (data ?? []).map((row) =>
      mapPaymentAllocationRow(row as Record<string, unknown>),
    )
    if (filters.quotationId) {
      const pays = await this.listCustomerPayments(filters.quotationId)
      const ids = new Set(pays.map((p) => p.id))
      rows = rows.filter((a) => ids.has(a.paymentId))
    }
    return rows
  },

  async listCustomerAdvances(quotationId: string): Promise<CustomerAdvance[]> {
    const qid = requireUuid(quotationId, '報價')
    const { data, error } = await sb()
      .from('customer_advances')
      .select(
        'id, organization_id, quotation_id, advance_number, amount, remaining_amount, status, received_at, notes, created_at, created_by',
      )
      .eq('quotation_id', qid)
      .order('created_at', { ascending: false })
    if (error) throw new AppError(toUserMessage(error, '無法載入預收款'))
    return (data ?? []).map((row) => mapCustomerAdvanceRow(row as Record<string, unknown>))
  },

  async listAdvanceApplications(filters: {
    advanceId?: string
    billingDocumentId?: string
    quotationId?: string
  }): Promise<AdvanceApplication[]> {
    let q = sb()
      .from('advance_applications')
      .select(
        'id, organization_id, advance_id, billing_document_id, amount, created_at, created_by',
      )
    if (filters.advanceId) q = q.eq('advance_id', requireUuid(filters.advanceId, '預收'))
    if (filters.billingDocumentId) {
      q = q.eq(
        'billing_document_id',
        requireUuid(filters.billingDocumentId, '請款單'),
      )
    }
    const { data, error } = await q
    if (error) throw new AppError(toUserMessage(error, '無法載入預收抵充'))
    let rows = (data ?? []).map((row) =>
      mapAdvanceApplicationRow(row as Record<string, unknown>),
    )
    if (filters.quotationId) {
      const adv = await this.listCustomerAdvances(filters.quotationId)
      const ids = new Set(adv.map((a) => a.id))
      rows = rows.filter((a) => ids.has(a.advanceId))
    }
    return rows
  },

  async createCustomerPayment(
    actor: AppUser,
    input: {
      quotationId: string
      amount: number
      method: PaymentMethod
      notes?: string
    },
  ): Promise<CustomerPayment> {
    assertCanManagePayments(permissionRoleOf(actor))
    const quote = await this.getQuotation(input.quotationId)
    assertSameOrganization(actor.organizationId, quote.organizationId)
    const gate = canRecordPaymentForQuote(quote)
    if (!gate.ok) throw new AppError(gate.reason)
    const amount = Number(input.amount) || 0
    if (amount <= 0) throw new AppError('收款金額必須大於 0')
    const paymentNumber = `PAY-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`
    const { data, error } = await sb()
      .from('customer_payments')
      .insert({
        quotation_id: quote.id,
        payment_number: paymentNumber,
        amount,
        method: input.method,
        status: 'confirmed',
        notes: input.notes ?? null,
        created_by: actor.id,
      })
      .select(
        'id, organization_id, quotation_id, payment_number, amount, method, status, received_at, notes, created_at, created_by',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法登錄收款'))
    return mapCustomerPaymentRow(data as Record<string, unknown>)
  },

  async allocatePayment(
    actor: AppUser,
    input: {
      paymentId: string
      billingDocumentId: string
      amount: number
    },
  ): Promise<PaymentAllocation> {
    assertCanManagePayments(permissionRoleOf(actor))
    const pid = requireUuid(input.paymentId, '收款')
    const { data: payRow, error: payErr } = await sb()
      .from('customer_payments')
      .select(
        'id, organization_id, quotation_id, payment_number, amount, method, status, received_at, notes, created_at, created_by',
      )
      .eq('id', pid)
      .maybeSingle()
    if (payErr) throw new AppError(toUserMessage(payErr, '無法讀取收款'))
    if (!payRow) throw new AppError('找不到收款')
    const payment = mapCustomerPaymentRow(payRow as Record<string, unknown>)
    assertSameOrganization(actor.organizationId, payment.organizationId)
    if (payment.status !== 'confirmed') throw new AppError('找不到已確認收款')
    const docs = await this.listBillingDocuments(payment.quotationId)
    const doc = docs.find((d) => d.id === input.billingDocumentId)
    if (!doc || doc.status !== 'issued') {
      throw new AppError('只能分配到已開立的請款單')
    }
    const onPayment = await this.listPaymentAllocations({ paymentId: payment.id })
    const onBilling = await this.listPaymentAllocations({
      billingDocumentId: doc.id,
    })
    const onBillingAdv = await this.listAdvanceApplications({
      billingDocumentId: doc.id,
    })
    assertAllocationFits({
      paymentAmount: payment.amount,
      alreadyAllocatedOnPayment: sumAllocations(onPayment),
      allocating: input.amount,
      billingOpenAmount: billingDocumentOpenAmount({
        document: doc,
        allocations: onBilling,
        advanceApplications: onBillingAdv,
      }),
    })
    const { data, error } = await sb()
      .from('payment_allocations')
      .insert({
        payment_id: payment.id,
        billing_document_id: doc.id,
        amount: Number(input.amount),
        created_by: actor.id,
      })
      .select(
        'id, organization_id, payment_id, billing_document_id, amount, created_at, created_by',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '收款分配失敗'))
    return mapPaymentAllocationRow(data as Record<string, unknown>)
  },

  async createCustomerAdvance(
    actor: AppUser,
    input: { quotationId: string; amount: number; notes?: string },
  ): Promise<CustomerAdvance> {
    assertCanManagePayments(permissionRoleOf(actor))
    const quote = await this.getQuotation(input.quotationId)
    assertSameOrganization(actor.organizationId, quote.organizationId)
    const gate = canRecordPaymentForQuote(quote)
    if (!gate.ok) throw new AppError(gate.reason)
    const amount = Number(input.amount) || 0
    if (amount <= 0) throw new AppError('預收金額必須大於 0')
    const advanceNumber = `ADV-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`
    const { data, error } = await sb()
      .from('customer_advances')
      .insert({
        quotation_id: quote.id,
        advance_number: advanceNumber,
        amount,
        remaining_amount: amount,
        status: 'open',
        notes: input.notes ?? null,
        created_by: actor.id,
      })
      .select(
        'id, organization_id, quotation_id, advance_number, amount, remaining_amount, status, received_at, notes, created_at, created_by',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法登錄預收款'))
    return mapCustomerAdvanceRow(data as Record<string, unknown>)
  },

  async applyCustomerAdvance(
    actor: AppUser,
    input: {
      advanceId: string
      billingDocumentId: string
      amount: number
    },
  ): Promise<AdvanceApplication> {
    assertCanManagePayments(permissionRoleOf(actor))
    const aid = requireUuid(input.advanceId, '預收')
    const { data: advRow, error: advErr } = await sb()
      .from('customer_advances')
      .select(
        'id, organization_id, quotation_id, advance_number, amount, remaining_amount, status, received_at, notes, created_at, created_by',
      )
      .eq('id', aid)
      .maybeSingle()
    if (advErr) throw new AppError(toUserMessage(advErr, '無法讀取預收'))
    if (!advRow) throw new AppError('找不到預收款')
    const advance = mapCustomerAdvanceRow(advRow as Record<string, unknown>)
    assertSameOrganization(actor.organizationId, advance.organizationId)
    if (advance.status !== 'open') throw new AppError('預收款已關閉或作廢')
    const docs = await this.listBillingDocuments(advance.quotationId)
    const doc = docs.find((d) => d.id === input.billingDocumentId)
    if (!doc || doc.status !== 'issued') {
      throw new AppError('只能抵充已開立的請款單')
    }
    const onBilling = await this.listPaymentAllocations({
      billingDocumentId: doc.id,
    })
    const onBillingAdv = await this.listAdvanceApplications({
      billingDocumentId: doc.id,
    })
    assertAdvanceApplicationFits({
      advanceRemaining: advance.remainingAmount,
      applying: input.amount,
      billingOpenAmount: billingDocumentOpenAmount({
        document: doc,
        allocations: onBilling,
        advanceApplications: onBillingAdv,
      }),
    })
    const amt = Number(input.amount)
    const { data, error } = await sb()
      .from('advance_applications')
      .insert({
        advance_id: advance.id,
        billing_document_id: doc.id,
        amount: amt,
        created_by: actor.id,
      })
      .select(
        'id, organization_id, advance_id, billing_document_id, amount, created_at, created_by',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '預收抵充失敗'))
    const remaining = Math.round((advance.remainingAmount - amt) * 100) / 100
    await sb()
      .from('customer_advances')
      .update({
        remaining_amount: remaining,
        status: remaining <= 0.009 ? 'closed' : 'open',
      })
      .eq('id', advance.id)
    return mapAdvanceApplicationRow(data as Record<string, unknown>)
  },

  async listCustomerCreditNotes(
    quotationId: string,
  ): Promise<CustomerCreditNote[]> {
    const qid = requireUuid(quotationId, '報價')
    const { data, error } = await sb()
      .from('customer_credit_notes')
      .select(
        'id, organization_id, quotation_id, billing_document_id, credit_number, amount, reason, status, issued_at, created_at, created_by',
      )
      .eq('quotation_id', qid)
      .order('issued_at', { ascending: false })
    if (error) throw new AppError(toUserMessage(error, '無法載入折讓'))
    return (data ?? []).map((row) =>
      mapCustomerCreditNoteRow(row as Record<string, unknown>),
    )
  },

  async listCustomerRefunds(quotationId: string): Promise<CustomerRefund[]> {
    const qid = requireUuid(quotationId, '報價')
    const { data, error } = await sb()
      .from('customer_refunds')
      .select(
        'id, organization_id, quotation_id, payment_id, refund_number, amount, method, status, reason, refunded_at, created_at, created_by',
      )
      .eq('quotation_id', qid)
      .order('refunded_at', { ascending: false })
    if (error) throw new AppError(toUserMessage(error, '無法載入退款'))
    return (data ?? []).map((row) =>
      mapCustomerRefundRow(row as Record<string, unknown>),
    )
  },

  async createCustomerCreditNote(
    actor: AppUser,
    input: {
      quotationId: string
      amount: number
      reason: string
      billingDocumentId?: string | null
    },
  ): Promise<CustomerCreditNote> {
    assertCanManageRefunds(permissionRoleOf(actor))
    const quote = await this.getQuotation(input.quotationId)
    assertSameOrganization(actor.organizationId, quote.organizationId)
    const gate = canIssueCreditOrRefund(quote)
    if (!gate.ok) throw new AppError(gate.reason)
    const docs = await this.listBillingDocuments(quote.id)
    const notes = await this.listCustomerCreditNotes(quote.id)
    assertCreditNoteFits({
      billed: sumIssuedBillingAmount(docs),
      alreadyCredited: sumIssuedCredits(notes),
      crediting: input.amount,
    })
    if (input.billingDocumentId) {
      const doc = docs.find((d) => d.id === input.billingDocumentId)
      if (!doc || doc.status !== 'issued') {
        throw new AppError('折讓僅能關聯已開立請款單')
      }
    }
    const creditNumber = `CN-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`
    const { data, error } = await sb()
      .from('customer_credit_notes')
      .insert({
        quotation_id: quote.id,
        billing_document_id: input.billingDocumentId || null,
        credit_number: creditNumber,
        amount: Number(input.amount),
        reason: input.reason.trim() || '折讓',
        status: 'issued',
        created_by: actor.id,
      })
      .select(
        'id, organization_id, quotation_id, billing_document_id, credit_number, amount, reason, status, issued_at, created_at, created_by',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法開立折讓'))
    return mapCustomerCreditNoteRow(data as Record<string, unknown>)
  },

  async createCustomerRefund(
    actor: AppUser,
    input: {
      quotationId: string
      paymentId: string
      amount: number
      method: PaymentMethod
      reason: string
    },
  ): Promise<CustomerRefund> {
    assertCanManageRefunds(permissionRoleOf(actor))
    const quote = await this.getQuotation(input.quotationId)
    assertSameOrganization(actor.organizationId, quote.organizationId)
    const gate = canIssueCreditOrRefund(quote)
    if (!gate.ok) throw new AppError(gate.reason)
    const payments = await this.listCustomerPayments(quote.id)
    const payment = payments.find((p) => p.id === input.paymentId)
    if (!payment || payment.status !== 'confirmed') {
      throw new AppError('退款必須對應已確認的原收款（原收款保留）')
    }
    const prior = await this.listCustomerRefunds(quote.id)
    assertRefundFits({
      paymentAmount: payment.amount,
      alreadyRefundedOnPayment: refundsOnPayment(payment.id, prior),
      refunding: input.amount,
    })
    const refundNumber = `REF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`
    const { data, error } = await sb()
      .from('customer_refunds')
      .insert({
        quotation_id: quote.id,
        payment_id: payment.id,
        refund_number: refundNumber,
        amount: Number(input.amount),
        method: input.method,
        status: 'confirmed',
        reason: input.reason.trim() || '退款',
        created_by: actor.id,
      })
      .select(
        'id, organization_id, quotation_id, payment_id, refund_number, amount, method, status, reason, refunded_at, created_at, created_by',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法登錄退款'))
    return mapCustomerRefundRow(data as Record<string, unknown>)
  },

  async listCaseOperatingCosts(
    quotationId: string,
  ): Promise<CaseOperatingCost[]> {
    const qid = requireUuid(quotationId, '報價')
    const { data, error } = await sb()
      .from('case_operating_costs')
      .select(
        'id, organization_id, quotation_id, kind, description, amount, status, warranty_free, confirmed_at, created_at, created_by',
      )
      .eq('quotation_id', qid)
      .order('confirmed_at', { ascending: false })
    if (error) throw new AppError(toUserMessage(error, '無法載入營運成本'))
    return (data ?? []).map((row) =>
      mapCaseOperatingCostRow(row as Record<string, unknown>),
    )
  },

  async createCaseOperatingCost(
    actor: AppUser,
    input: {
      quotationId: string
      kind: OperatingCostKind
      description: string
      amount: number
      warrantyFree?: boolean
    },
  ): Promise<CaseOperatingCost> {
    assertCanRecordOperatingCost(permissionRoleOf(actor), false)
    assertOperatingCostAmount(input.amount)
    const quote = await this.getQuotation(input.quotationId)
    assertSameOrganization(actor.organizationId, quote.organizationId)
    if (quote.deletedAt) throw new AppError('報價案件已刪除')
    const { data, error } = await sb()
      .from('case_operating_costs')
      .insert({
        quotation_id: quote.id,
        kind: input.kind,
        description: input.description.trim() || '已確認營運成本',
        amount: Number(input.amount),
        status: 'confirmed',
        warranty_free: Boolean(input.warrantyFree),
        created_by: actor.id,
      })
      .select(
        'id, organization_id, quotation_id, kind, description, amount, status, warranty_free, confirmed_at, created_at, created_by',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法登錄營運成本'))
    return mapCaseOperatingCostRow(data as Record<string, unknown>)
  },
} satisfies ThisType<Pick<RepositoryContext, 'getQuotation' | 'listAdvanceApplications' | 'listBillingDocuments' | 'listCustomerAdvances' | 'listCustomerCreditNotes' | 'listCustomerPayments' | 'listCustomerRefunds' | 'listPaymentAllocations'>>
