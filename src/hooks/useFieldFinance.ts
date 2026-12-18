import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isBossLike } from '@/domain/roleGroups'
import { isFormalMode } from '@/lib/dataMode'
import { toUserMessage } from '@/lib/errors'
import { localDb } from '@/lib/localDb'
import { isBrowserOnline } from '@/lib/connectivity'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { useUser } from '@/hooks/useUser'

export const fieldFinanceKeys = {
  all: ['field-finance'] as const,
}

export function useFieldFinance(userId: string | undefined) {
  const queryClient = useQueryClient()
  const formal = isFormalMode()
  const { user } = useUser()

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: fieldFinanceKeys.all })
  }

  const expensesQuery = useQuery({
    queryKey: [...fieldFinanceKeys.all, 'expenses'],
    enabled: Boolean(userId),
    queryFn: async () => {
      try {
        return formal
          ? await supabaseRepos.listExpenseReports(user!)
          : localDb.listExpenseReports()
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入支出'))
      }
    },
  })

  const receiptsQuery = useQuery({
    queryKey: [...fieldFinanceKeys.all, 'receipts'],
    enabled: Boolean(userId),
    queryFn: async () => {
      try {
        return formal
          ? await supabaseRepos.listCashReceipts(user!)
          : localDb.listCashReceipts()
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入收款'))
      }
    },
  })

  const receiptLinksQuery = useQuery({
    queryKey: [...fieldFinanceKeys.all, 'receipt-payment-links'],
    enabled: Boolean(userId && user && formal && isBossLike(user)),
    queryFn: () => supabaseRepos.listReceiptPaymentLinks(user!),
  })

  const advancesQuery = useQuery({
    queryKey: [...fieldFinanceKeys.all, 'advances'],
    enabled: Boolean(userId),
    queryFn: async () => {
      try {
        if (formal) return await supabaseRepos.listEmployeeAdvances(user!)
        if (isBossLike(user)) {
          return localDb.listEmployeeAdvances()
        }
        return localDb.listEmployeeAdvances({ employeeId: userId })
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入代墊'))
      }
    },
  })

  const createExpense = useMutation({
    mutationFn: async (input: {
      siteId?: string | null
      temporaryLocationId?: string | null
      item: string
      expenseCategoryId?: string | null
      spentOn?: string | null
      amount: number
      note?: string | null
      locationText?: string | null
      misc?: boolean
      receiptPhotoPath?: string | null
      receiptFiles?: File[]
      assertConnected?: () => void
    }) => {
      if (!user) throw new Error('尚未登入')
      return runOnlineOperation(async (assertConnected) => {
      let receiptPhotoPath = input.receiptPhotoPath ?? null
      if (formal && input.receiptFiles?.length) {
        const paths: string[] = []
        for (const file of input.receiptFiles) {
          paths.push(
            await supabaseRepos.uploadReceiptPhoto({
              assertConnected,
              file,
              siteId: input.misc ? null : input.siteId,
            }),
          )
        }
        receiptPhotoPath = paths[0] ?? null
      } else if (!formal && input.receiptFiles?.length) {
        receiptPhotoPath = `local-receipt:${input.receiptFiles[0].name}`
      }
      const payload = {
        siteId: input.siteId,
        temporaryLocationId: input.temporaryLocationId,
        item: input.item,
        expenseCategoryId: input.expenseCategoryId,
        spentOn: input.spentOn,
        amount: input.amount,
        note: input.note,
        locationText: input.locationText,
        misc: input.misc,
        receiptPhotoPath,
      }
      assertConnected()
      return formal
        ? supabaseRepos.createExpenseReport(user, { ...payload, assertConnected })
        : localDb.createExpenseReport(user, payload)
      }, input.assertConnected)
    },
    onSuccess: invalidate,
  })

  const reviewExpense = useMutation({
    mutationFn: async (input: {
      id: string
      decision: 'confirm' | 'return' | 'cancel'
      note?: string | null
    }) => {
      if (!user) throw new Error('尚未登入')
      return formal
        ? supabaseRepos.reviewExpenseReport(user, input)
        : localDb.reviewExpenseReport(user, input)
    },
    onSuccess: invalidate,
  })

  const cancelExpense = useMutation({
    mutationFn: async (input: { id: string; note?: string | null }) => {
      if (!user) throw new Error('尚未登入')
      return formal
        ? supabaseRepos.cancelExpenseReport(user, input)
        : localDb.cancelExpenseReport(user, input)
    },
    onSuccess: invalidate,
  })

  const createReceipt = useMutation({
    mutationFn: async (input: {
      siteId?: string | null
      temporaryLocationId?: string | null
      amount: number
      sourceNote?: string | null
      locationText?: string | null
      misc?: boolean
      quotationId?: string | null
      receivedOn?: string | null
      proofFiles?: File[]
      assertConnected?: () => void
    }) => {
      if (!user) throw new Error('尚未登入')
      return runOnlineOperation(async (assertConnected) => {
      let proofPhotoPath: string | null = null
      if (formal && input.proofFiles?.length) {
        proofPhotoPath = await supabaseRepos.uploadReceiptPhoto({
              assertConnected,
          file: input.proofFiles[0],
          siteId: input.misc ? null : input.siteId,
        })
      } else if (!formal && input.proofFiles?.length) {
        proofPhotoPath = `local-receipt:${input.proofFiles[0].name}`
      }
      const payload = {
        siteId: input.siteId,
        temporaryLocationId: input.temporaryLocationId,
        amount: input.amount,
        sourceNote: input.sourceNote,
        locationText: input.locationText,
        misc: input.misc,
        quotationId: input.quotationId,
        receivedOn: input.receivedOn,
        proofPhotoPath,
      }
      assertConnected()
      return formal
        ? supabaseRepos.createCashReceipt(user, { ...payload, assertConnected })
        : localDb.createCashReceipt(user, payload)
      }, input.assertConnected)
    },
    onSuccess: invalidate,
  })

  const confirmReceipt = useMutation({
    mutationFn: async (input: {
      id: string
      decision: 'confirm' | 'return' | 'cancel'
      note?: string | null
    }) => {
      if (!user) throw new Error('尚未登入')
      return formal
        ? supabaseRepos.confirmCashReceipt(user, input)
        : localDb.confirmCashReceipt(user, input)
    },
    onSuccess: invalidate,
  })

  const linkReceiptQuote = useMutation({
    mutationFn: async (input: { id: string; quotationId: string | null }) => {
      if (!user) throw new Error('尚未登入')
      return formal
        ? supabaseRepos.linkCashReceiptQuote(user, input)
        : localDb.linkCashReceiptQuote(user, input)
    },
    onSuccess: invalidate,
  })

  const cancelReceipt = useMutation({
    mutationFn: async (input: { id: string; note?: string | null }) => {
      if (!user) throw new Error('尚未登入')
      return formal
        ? supabaseRepos.cancelCashReceipt(user, input)
        : localDb.cancelCashReceipt(user, input)
    },
    onSuccess: invalidate,
  })

  const purgeExpense = useMutation({
    mutationFn: async (input: { id: string }) => {
      if (!user) throw new Error('尚未登入')
      return formal
        ? supabaseRepos.purgeExpenseReport(user, input)
        : localDb.purgeExpenseReport(user, input)
    },
    onSuccess: invalidate,
  })

  const purgeReceipt = useMutation({
    mutationFn: async (input: { id: string }) => {
      if (!user) throw new Error('尚未登入')
      return formal
        ? supabaseRepos.purgeCashReceipt(user, input)
        : localDb.purgeCashReceipt(user, input)
    },
    onSuccess: invalidate,
  })

  const linkReceiptPayment = useMutation({
    mutationFn: async (input: { receiptId: string; paymentId?: string | null; method?: import('@/domain/types').PaymentMethod }) => {
      if (!user || !formal) throw new Error('僅正式模式可整合收款')
      if (!isBrowserOnline()) throw new Error('請先連線，再整合收款')
      return supabaseRepos.linkReceiptPayment(user, input)
    },
    networkMode: 'always',
    retry: false,
    onSuccess: () => {
      invalidate()
      void queryClient.invalidateQueries({ queryKey: ['payments'] })
    },
  })

  const voidLinkedReceiptPayment = useMutation({
    mutationFn: async (input: { receiptId: string; reason: string }) => {
      if (!user || !formal) throw new Error('僅正式模式可作廢關聯收款')
      if (!isBrowserOnline()) throw new Error('請先連線，再作廢關聯收款')
      return supabaseRepos.voidLinkedReceiptPayment(user, input.receiptId, input.reason)
    },
    networkMode: 'always',
    retry: false,
    onSuccess: () => {
      invalidate()
      void queryClient.invalidateQueries({ queryKey: ['payments'] })
    },
  })

  const createAdvance = useMutation({
    mutationFn: async (input: {
      siteId?: string | null
      temporaryLocationId?: string | null
      item: string
      amount: number
      note?: string | null
      locationText?: string | null
      misc?: boolean
      receiptFiles?: File[]
      assertConnected?: () => void
    }) => {
      if (!user) throw new Error('尚未登入')
      return runOnlineOperation(async (assertConnected) => {
      let receiptPhotoPath: string | null = null
      if (formal && input.receiptFiles?.length) {
        receiptPhotoPath = await supabaseRepos.uploadReceiptPhoto({
              assertConnected,
          file: input.receiptFiles[0],
          siteId: input.misc ? null : input.siteId,
        })
      } else if (!formal && input.receiptFiles?.length) {
        receiptPhotoPath = `local-receipt:${input.receiptFiles[0].name}`
      }
      const payload = {
        siteId: input.siteId,
        temporaryLocationId: input.temporaryLocationId,
        item: input.item,
        amount: input.amount,
        note: input.note,
        locationText: input.locationText,
        misc: input.misc,
        receiptPhotoPath,
      }
      assertConnected()
      return formal
        ? supabaseRepos.createEmployeeAdvance(user, { ...payload, assertConnected })
        : localDb.createEmployeeAdvance(user, payload)
      }, input.assertConnected)
    },
    onSuccess: invalidate,
  })

  const settleAdvances = useMutation({
    mutationFn: async (input: {
      advanceIds: string[]
      note?: string | null
    }) => {
      if (!user) throw new Error('尚未登入')
      return formal
        ? supabaseRepos.batchSettleEmployeeAdvances(user, input)
        : localDb.batchSettleEmployeeAdvances(user, input)
    },
    onSuccess: invalidate,
  })

  const cancelAdvance = useMutation({
    mutationFn: async (input: { id: string; note?: string | null }) => {
      if (!user) throw new Error('尚未登入')
      return formal
        ? supabaseRepos.cancelEmployeeAdvance(user, input)
        : localDb.cancelEmployeeAdvance(user, input)
    },
    onSuccess: invalidate,
  })

  return {
    expenses: expensesQuery.data ?? [],
    receipts: receiptsQuery.data ?? [],
    receiptPaymentLinks: receiptLinksQuery.data ?? [],
    receiptPaymentReady: !formal || (receiptsQuery.isSuccess && !receiptsQuery.isFetching && (!user || !isBossLike(user) || (receiptLinksQuery.isSuccess && !receiptLinksQuery.isFetching))),
    advances: advancesQuery.data ?? [],
    ledgerLoading: expensesQuery.isLoading || receiptsQuery.isLoading,
    ledgerError: expensesQuery.error || receiptsQuery.error,
    ledgerRefreshing: expensesQuery.isFetching || receiptsQuery.isFetching,
    advancesLoading: advancesQuery.isLoading,
    advancesError: advancesQuery.error,
    advancesRefreshing: advancesQuery.isFetching,
    receiptLinksError: receiptLinksQuery.error,
    createExpense: createExpense.mutateAsync,
    isCreatingExpense: createExpense.isPending,
    createExpenseError: createExpense.error,
    reviewExpense: reviewExpense.mutateAsync,
    cancelExpense: cancelExpense.mutateAsync,
    purgeExpense: purgeExpense.mutateAsync,
    createReceipt: createReceipt.mutateAsync,
    isCreatingReceipt: createReceipt.isPending,
    createReceiptError: createReceipt.error,
    confirmReceipt: confirmReceipt.mutateAsync,
    confirmReceiptError: confirmReceipt.error,
    linkReceiptQuote: linkReceiptQuote.mutateAsync,
    linkReceiptPayment: linkReceiptPayment.mutateAsync,
    isLinkingReceiptPayment: linkReceiptPayment.isPending,
    voidLinkedReceiptPayment: voidLinkedReceiptPayment.mutateAsync,
    isVoidingLinkedReceiptPayment: voidLinkedReceiptPayment.isPending,
    cancelReceipt: cancelReceipt.mutateAsync,
    purgeReceipt: purgeReceipt.mutateAsync,
    createAdvance: createAdvance.mutateAsync,
    isCreatingAdvance: createAdvance.isPending,
    createAdvanceError: createAdvance.error,
    settleAdvances: settleAdvances.mutateAsync,
    isSettlingAdvances: settleAdvances.isPending,
    settleAdvancesError: settleAdvances.error,
    cancelAdvance: cancelAdvance.mutateAsync,
  }
}
