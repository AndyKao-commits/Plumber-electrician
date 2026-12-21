import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { assertOnlineForOp } from '@/lib/onlineOperation'
import type {
  ChangeOrderKind,
  ChangeOrderStatus,
  OperatingCostKind,
  PaymentMethod,
  QuotationItemKind,
  QuoteExportFormat,
  QuoteWorkflowStatus,
  TaxMode,
} from '@/domain/types'
import { toUserMessage } from '@/lib/errors'
import { isBrowserOnline } from '@/lib/connectivity'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { useUser } from '@/hooks/useUser'
import { permissionRoleOf } from '@/domain/roleGroups'
import { hasPermission, PERMISSIONS } from '@/domain/permissions'

export const quoteKeys = {
  all: ['quotes'] as const,
  one: (id: string) => ['quotes', id] as const,
  items: (quoteId: string) => ['quote-items', quoteId] as const,
  versions: (quoteId: string) => ['quote-versions', quoteId] as const,
  changeOrders: (quoteId?: string) =>
    quoteId
      ? (['change-orders', quoteId] as const)
      : (['change-orders'] as const),
  changeOrderItems: (changeOrderId: string) =>
    ['change-order-items', changeOrderId] as const,
  billing: (quoteId: string) => ['billing', quoteId] as const,
  billingAll: ['billing'] as const,
  payments: (quoteId: string) => ['payments', quoteId] as const,
  refunds: (quoteId: string) => ['refunds', quoteId] as const,
  operatingCosts: (quoteId: string) => ['operating-costs', quoteId] as const,
}

export function useQuotes(userId: string | undefined) {
  const queryClient = useQueryClient()
  const { user } = useUser()

  const listQuery = useQuery({
    queryKey: quoteKeys.all,
    enabled: Boolean(userId),
    queryFn: async () => {
      try {
        return await supabaseRepos.listQuotations()
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入報價'))
      }
    },
  })

  const changeOrdersQuery = useQuery({
    queryKey: quoteKeys.changeOrders(),
    enabled: Boolean(userId),
    queryFn: async () => {
      try {
        return await supabaseRepos.listChangeOrders()
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入追加減'))
      }
    },
  })

  const billingQuery = useQuery({
    queryKey: quoteKeys.billingAll,
    enabled: Boolean(userId),
    queryFn: async () => {
      try {
        return await supabaseRepos.listBillingDocuments()
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入請款單'))
      }
    },
  })

  const createMutation = useMutation({
    mutationFn: async (input: {
      title: string
      projectId?: string | null
      taxMode: TaxMode
      customerName?: string
      siteAddress?: string
      paymentTerms?: string
      validUntil?: string | null
      notes?: string
      discount?: number
    }) => {
      if (!userId || !user) throw new Error('尚未登入')
      assertOnlineForOp('quote_create', isBrowserOnline())
      try {
        return await supabaseRepos.createQuotation(user, input)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法建立報價'))
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: quoteKeys.all })
    },
  })

  return {
    quotes: listQuery.data ?? [],
    changeOrders: changeOrdersQuery.data ?? [],
    billingDocuments: billingQuery.data ?? [],
    isLoading: listQuery.isLoading,
    listError: listQuery.error,
    billingLoading: changeOrdersQuery.isLoading || billingQuery.isLoading,
    billingError: changeOrdersQuery.error || billingQuery.error,
    refreshing: listQuery.isFetching,
    billingRefreshing: changeOrdersQuery.isFetching || billingQuery.isFetching,
    createQuote: createMutation.mutateAsync,
    isCreating: createMutation.isPending,
    createError: createMutation.error,
  }
}

export function useQuoteDetail(quoteId: string | undefined) {
  const queryClient = useQueryClient()
  const { user } = useUser()

  const quoteQuery = useQuery({
    queryKey: quoteId ? quoteKeys.one(quoteId) : ['quotes', 'none'],
    enabled: Boolean(quoteId),
    queryFn: async () => {
      if (!quoteId) return null
      try {
        return await supabaseRepos.getQuotation(quoteId)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入報價案件'))
      }
    },
  })

  const itemsQuery = useQuery({
    queryKey: quoteId ? quoteKeys.items(quoteId) : ['quote-items', 'none'],
    enabled: Boolean(quoteId),
    queryFn: async () => {
      if (!quoteId) return []
      try {
        return await supabaseRepos.listQuotationItems(quoteId)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入報價細項'))
      }
    },
  })

  const versionsQuery = useQuery({
    queryKey: quoteId ? quoteKeys.versions(quoteId) : ['quote-versions', 'none'],
    enabled: Boolean(quoteId),
    queryFn: async () => {
      if (!quoteId) return []
      try {
        return await supabaseRepos.listQuotationVersions(quoteId)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入版本'))
      }
    },
  })

  const changeOrdersQuery = useQuery({
    queryKey: quoteId
      ? quoteKeys.changeOrders(quoteId)
      : ['change-orders', 'none'],
    enabled: Boolean(quoteId),
    queryFn: async () => {
      if (!quoteId) return []
      try {
        return await supabaseRepos.listChangeOrders(quoteId)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入追加減'))
      }
    },
  })

  const milestonesQuery = useQuery({
    queryKey: quoteId ? [...quoteKeys.billing(quoteId), 'milestones'] : ['billing-ms', 'none'],
    enabled: Boolean(quoteId),
    queryFn: async () => {
      if (!quoteId) return []
      try {
        return await supabaseRepos.listBillingMilestones(quoteId)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入請款節點'))
      }
    },
  })

  const billingDocsQuery = useQuery({
    queryKey: quoteId ? quoteKeys.billing(quoteId) : ['billing-docs', 'none'],
    enabled: Boolean(quoteId),
    queryFn: async () => {
      if (!quoteId) return []
      try {
        return await supabaseRepos.listBillingDocuments(quoteId)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入請款單'))
      }
    },
  })

  function invalidateAll() {
    if (!quoteId) return
    void queryClient.invalidateQueries({ queryKey: quoteKeys.all })
    void queryClient.invalidateQueries({ queryKey: quoteKeys.one(quoteId) })
    void queryClient.invalidateQueries({ queryKey: quoteKeys.items(quoteId) })
    void queryClient.invalidateQueries({
      queryKey: quoteKeys.versions(quoteId),
    })
    void queryClient.invalidateQueries({
      queryKey: quoteKeys.changeOrders(quoteId),
    })
    void queryClient.invalidateQueries({
      queryKey: quoteKeys.changeOrders(),
    })
    void queryClient.invalidateQueries({ queryKey: quoteKeys.billing(quoteId) })
    void queryClient.invalidateQueries({ queryKey: quoteKeys.billingAll })
    void queryClient.invalidateQueries({
      queryKey: quoteKeys.payments(quoteId),
    })
    void queryClient.invalidateQueries({
      queryKey: quoteKeys.refunds(quoteId),
    })
    void queryClient.invalidateQueries({
      queryKey: quoteKeys.operatingCosts(quoteId),
    })
  }

  const updateMeta = useMutation({
    mutationFn: async (
      patch: Parameters<typeof supabaseRepos.updateQuotationMeta>[2],
    ) => {
      if (!user || !quoteId) throw new Error('尚未登入')
      assertOnlineForOp('quote_create', isBrowserOnline())
      return supabaseRepos.updateQuotationMeta(user, quoteId, patch)
    },
    onSuccess: invalidateAll,
  })

  const addItem = useMutation({
    mutationFn: async (input: {
      kind: QuotationItemKind
      description: string
      qty: number
      unit?: string
      unitPrice: number
    }) => {
      if (!user || !quoteId) throw new Error('尚未登入')
      assertOnlineForOp('quote_create', isBrowserOnline())
      return supabaseRepos.addQuotationItem(user, { quotationId: quoteId, ...input })
    },
    onSuccess: invalidateAll,
  })

  const updateItem = useMutation({
    mutationFn: async (input: {
      itemId: string
      patch: Parameters<typeof supabaseRepos.updateQuotationItem>[2]
    }) => {
      if (!user) throw new Error('尚未登入')
      assertOnlineForOp('quote_create', isBrowserOnline())
      return supabaseRepos.updateQuotationItem(user, input.itemId, input.patch)
    },
    onSuccess: invalidateAll,
  })

  const removeItem = useMutation({
    mutationFn: async (itemId: string) => {
      if (!user) throw new Error('尚未登入')
      assertOnlineForOp('quote_create', isBrowserOnline())
      await supabaseRepos.removeQuotationItem(user, itemId)
    },
    onSuccess: invalidateAll,
  })

  const reorderItems = useMutation({
    mutationFn: async (orderedIds: string[]) => {
      if (!user || !quoteId) throw new Error('尚未登入')
      assertOnlineForOp('quote_create', isBrowserOnline())
      await supabaseRepos.reorderQuotationItems(user, quoteId, orderedIds)
    },
    onSuccess: invalidateAll,
  })

  const exportVersion = useMutation({
    mutationFn: async (format: QuoteExportFormat = 'snapshot') => {
      if (!user || !quoteId) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      return supabaseRepos.exportQuotationVersion(user, quoteId, format)
    },
    onSuccess: invalidateAll,
  })

  const setStatus = useMutation({
    mutationFn: async (workflowStatus: QuoteWorkflowStatus) => {
      if (!user || !quoteId) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      return supabaseRepos.setQuoteWorkflowStatus(user, quoteId, workflowStatus)
    },
    onSuccess: invalidateAll,
  })

  const softDeleteVersion = useMutation({
    mutationFn: async (input: { versionId: string; reason?: string }) => {
      if (!user) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      try {
        await supabaseRepos.softDeleteQuotationVersion(
            user,
            input.versionId,
            input.reason,
          )
      } catch (e) {
        throw new Error(toUserMessage(e, '刪除版本失敗'))
      }
    },
    onSuccess: invalidateAll,
  })

  const softDeleteCase = useMutation({
    mutationFn: async (reason?: string) => {
      if (!user || !quoteId) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      try {
        await supabaseRepos.softDeleteQuotation(user, quoteId, reason)
      } catch (e) {
        throw new Error(toUserMessage(e, '刪除案件失敗'))
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: quoteKeys.all })
      if (quoteId) {
        void queryClient.removeQueries({ queryKey: quoteKeys.one(quoteId) })
        void queryClient.removeQueries({ queryKey: quoteKeys.items(quoteId) })
        void queryClient.removeQueries({
          queryKey: quoteKeys.versions(quoteId),
        })
        void queryClient.removeQueries({
          queryKey: quoteKeys.changeOrders(quoteId),
        })
      }
    },
  })

  const createChangeOrder = useMutation({
    mutationFn: async (input: {
      kind: ChangeOrderKind
      title: string
      notes?: string
    }) => {
      if (!user || !quoteId) throw new Error('尚未登入')
      assertOnlineForOp('quote_create', isBrowserOnline())
      return supabaseRepos.createChangeOrder(user, {
            quotationId: quoteId,
            ...input,
          })
    },
    onSuccess: invalidateAll,
  })

  const addChangeOrderItem = useMutation({
    mutationFn: async (input: {
      changeOrderId: string
      kind: QuotationItemKind
      description: string
      qty: number
      unit?: string
      unitPrice: number
    }) => {
      if (!user) throw new Error('尚未登入')
      assertOnlineForOp('quote_create', isBrowserOnline())
      return supabaseRepos.addChangeOrderItem(user, input)
    },
    onSuccess: invalidateAll,
  })

  const removeChangeOrderItem = useMutation({
    mutationFn: async (itemId: string) => {
      if (!user) throw new Error('尚未登入')
      assertOnlineForOp('quote_create', isBrowserOnline())
      await supabaseRepos.removeChangeOrderItem(user, itemId)
    },
    onSuccess: invalidateAll,
  })

  const setChangeOrderStatus = useMutation({
    mutationFn: async (input: {
      changeOrderId: string
      status: ChangeOrderStatus
    }) => {
      if (!user) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      return supabaseRepos.setChangeOrderStatus(
            user,
            input.changeOrderId,
            input.status,
          )
    },
    onSuccess: invalidateAll,
  })

  const listChangeOrderItems = async (changeOrderId: string) => {
    try {
      return await supabaseRepos.listChangeOrderItems(changeOrderId)
    } catch (e) {
      throw new Error(toUserMessage(e, '無法載入追加減細項'))
    }
  }

  const createBillingMilestone = useMutation({
    mutationFn: async (input: {
      code: string
      title: string
      plannedAmount: number
    }) => {
      if (!user || !quoteId) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      return supabaseRepos.createBillingMilestone(user, {
            quotationId: quoteId,
            ...input,
          })
    },
    onSuccess: invalidateAll,
  })

  const createBillingDocument = useMutation({
    mutationFn: async (input: { milestoneId: string; title?: string }) => {
      if (!user || !quoteId) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      return supabaseRepos.createBillingDocument(user, {
            quotationId: quoteId,
            ...input,
          })
    },
    onSuccess: invalidateAll,
  })

  const manageBillingRecord = useMutation({
    mutationFn: async (input: Omit<Parameters<typeof supabaseRepos.manageBillingRecord>[1], 'quotationId'>) => {
      if (!user || !quoteId) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      await supabaseRepos.manageBillingRecord(user, { ...input, quotationId: quoteId })
    },
    onSuccess: invalidateAll,
  })

  const issueBillingDocument = useMutation({
    mutationFn: async (documentId: string) => {
      if (!user) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      return supabaseRepos.issueBillingDocument(user, documentId)
    },
    onSuccess: invalidateAll,
  })

  const paymentsQuery = useQuery({
    queryKey: quoteId ? quoteKeys.payments(quoteId) : ['payments', 'none'],
    enabled: Boolean(quoteId),
    queryFn: async () => {
      if (!quoteId) {
        return {
          payments: [],
          allocations: [],
          advances: [],
          advanceApplications: [],
        }
      }
      try {
        const [payments, advances] = await Promise.all([
            supabaseRepos.listCustomerPayments(quoteId),
            supabaseRepos.listCustomerAdvances(quoteId),
          ])
          const [allocations, advanceApplications] = await Promise.all([
            supabaseRepos.listPaymentAllocations({ quotationId: quoteId }),
            supabaseRepos.listAdvanceApplications({ quotationId: quoteId }),
          ])
          return { payments, allocations, advances, advanceApplications }
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入收款／預收'))
      }
    },
  })

  const createCustomerPayment = useMutation({
    mutationFn: async (input: {
      amount: number
      method: PaymentMethod
      notes?: string
    }) => {
      if (!user || !quoteId) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      return supabaseRepos.createCustomerPayment(user, {
            quotationId: quoteId,
            ...input,
          })
    },
    onSuccess: invalidateAll,
  })

  const allocatePayment = useMutation({
    mutationFn: async (input: {
      paymentId: string
      billingDocumentId: string
      amount: number
    }) => {
      if (!user) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      return supabaseRepos.allocatePayment(user, input)
    },
    onSuccess: invalidateAll,
  })

  const createCustomerAdvance = useMutation({
    mutationFn: async (input: { amount: number; notes?: string }) => {
      if (!user || !quoteId) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      return supabaseRepos.createCustomerAdvance(user, {
            quotationId: quoteId,
            ...input,
          })
    },
    onSuccess: invalidateAll,
  })

  const applyCustomerAdvance = useMutation({
    mutationFn: async (input: {
      advanceId: string
      billingDocumentId: string
      amount: number
    }) => {
      if (!user) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      return supabaseRepos.applyCustomerAdvance(user, input)
    },
    onSuccess: invalidateAll,
  })

  const refundsQuery = useQuery({
    queryKey: quoteId ? quoteKeys.refunds(quoteId) : ['refunds', 'none'],
    enabled: Boolean(quoteId),
    queryFn: async () => {
      if (!quoteId) return { creditNotes: [], refunds: [] }
      try {
        const [creditNotes, refunds] = await Promise.all([
            supabaseRepos.listCustomerCreditNotes(quoteId),
            supabaseRepos.listCustomerRefunds(quoteId),
          ])
          return { creditNotes, refunds }
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入折讓／退款'))
      }
    },
  })

  const createCustomerCreditNote = useMutation({
    mutationFn: async (input: {
      amount: number
      reason: string
      billingDocumentId?: string | null
    }) => {
      if (!user || !quoteId) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      return supabaseRepos.createCustomerCreditNote(user, {
            quotationId: quoteId,
            ...input,
          })
    },
    onSuccess: invalidateAll,
  })

  const createCustomerRefund = useMutation({
    mutationFn: async (input: {
      paymentId: string
      amount: number
      method: PaymentMethod
      reason: string
    }) => {
      if (!user || !quoteId) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      return supabaseRepos.createCustomerRefund(user, {
            quotationId: quoteId,
            ...input,
          })
    },
    onSuccess: invalidateAll,
  })

  const operatingCostsQuery = useQuery({
    queryKey: quoteId
      ? quoteKeys.operatingCosts(quoteId)
      : ['operating-costs', 'none'],
    enabled: Boolean(quoteId && user && hasPermission(permissionRoleOf(user), PERMISSIONS.FINANCE_COST_READ)),
    queryFn: async () => {
      if (!quoteId) return []
      try {
        return supabaseRepos.listCaseOperatingCosts(quoteId)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入營運成本'))
      }
    },
  })

  const createCaseOperatingCost = useMutation({
    mutationFn: async (input: {
      kind: OperatingCostKind
      description: string
      amount: number
      warrantyFree?: boolean
    }) => {
      if (!user || !quoteId) throw new Error('尚未登入')
      assertOnlineForOp('quote_publish', isBrowserOnline())
      return supabaseRepos.createCaseOperatingCost(user, {
            quotationId: quoteId,
            ...input,
          })
    },
    onSuccess: invalidateAll,
  })

  return {
    quote: quoteQuery.data ?? null,
    items: itemsQuery.data ?? [],
    versions: versionsQuery.data ?? [],
    changeOrders: changeOrdersQuery.data ?? [],
    billingMilestones: milestonesQuery.data ?? [],
    billingDocuments: billingDocsQuery.data ?? [],
    payments: paymentsQuery.data?.payments ?? [],
    paymentAllocations: paymentsQuery.data?.allocations ?? [],
    advances: paymentsQuery.data?.advances ?? [],
    advanceApplications: paymentsQuery.data?.advanceApplications ?? [],
    creditNotes: refundsQuery.data?.creditNotes ?? [],
    refunds: refundsQuery.data?.refunds ?? [],
    operatingCosts: user && hasPermission(permissionRoleOf(user), PERMISSIONS.FINANCE_COST_READ) ? operatingCostsQuery.data ?? [] : [],
    isLoading: quoteQuery.isLoading || itemsQuery.isLoading,
    error: quoteQuery.error || itemsQuery.error,
    refreshing: quoteQuery.isFetching || itemsQuery.isFetching,
    versionsLoading: versionsQuery.isLoading,
    versionsError: versionsQuery.error,
    versionsRefreshing: versionsQuery.isFetching,
    billingLoading: changeOrdersQuery.isLoading || milestonesQuery.isLoading || billingDocsQuery.isLoading,
    billingError: changeOrdersQuery.error || milestonesQuery.error || billingDocsQuery.error,
    billingRefreshing: changeOrdersQuery.isFetching || milestonesQuery.isFetching || billingDocsQuery.isFetching,
    financeLoading: paymentsQuery.isLoading || refundsQuery.isLoading || operatingCostsQuery.isLoading,
    financeError: paymentsQuery.error || refundsQuery.error || (user && hasPermission(permissionRoleOf(user), PERMISSIONS.FINANCE_COST_READ) ? operatingCostsQuery.error : null),
    financeRefreshing: paymentsQuery.isFetching || refundsQuery.isFetching || operatingCostsQuery.isFetching,
    updateMeta: updateMeta.mutateAsync,
    addItem: addItem.mutateAsync,
    updateItem: updateItem.mutateAsync,
    removeItem: removeItem.mutateAsync,
    reorderItems: reorderItems.mutateAsync,
    exportVersion: exportVersion.mutateAsync,
    setStatus: setStatus.mutateAsync,
    softDeleteVersion: softDeleteVersion.mutateAsync,
    softDeleteCase: softDeleteCase.mutateAsync,
    createChangeOrder: createChangeOrder.mutateAsync,
    addChangeOrderItem: addChangeOrderItem.mutateAsync,
    removeChangeOrderItem: removeChangeOrderItem.mutateAsync,
    setChangeOrderStatus: setChangeOrderStatus.mutateAsync,
    listChangeOrderItems,
    createBillingMilestone: createBillingMilestone.mutateAsync,
    createBillingDocument: createBillingDocument.mutateAsync,
    issueBillingDocument: issueBillingDocument.mutateAsync,
    manageBillingRecord: manageBillingRecord.mutateAsync,
    createCustomerPayment: createCustomerPayment.mutateAsync,
    allocatePayment: allocatePayment.mutateAsync,
    createCustomerAdvance: createCustomerAdvance.mutateAsync,
    applyCustomerAdvance: applyCustomerAdvance.mutateAsync,
    createCustomerCreditNote: createCustomerCreditNote.mutateAsync,
    createCustomerRefund: createCustomerRefund.mutateAsync,
    createCaseOperatingCost: createCaseOperatingCost.mutateAsync,
    saving:
      updateMeta.isPending ||
      addItem.isPending ||
      updateItem.isPending ||
      removeItem.isPending ||
      reorderItems.isPending ||
      exportVersion.isPending ||
      setStatus.isPending ||
      softDeleteVersion.isPending ||
      softDeleteCase.isPending ||
      createChangeOrder.isPending ||
      addChangeOrderItem.isPending ||
      removeChangeOrderItem.isPending ||
      setChangeOrderStatus.isPending ||
      createBillingMilestone.isPending ||
      createBillingDocument.isPending ||
      issueBillingDocument.isPending ||
      manageBillingRecord.isPending ||
      createCustomerPayment.isPending ||
      allocatePayment.isPending ||
      createCustomerAdvance.isPending ||
      applyCustomerAdvance.isPending ||
      createCustomerCreditNote.isPending ||
      createCustomerRefund.isPending ||
      createCaseOperatingCost.isPending,
  }
}
