import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isBossLike } from '@/domain/roleGroups'
import { isFormalMode } from '@/lib/dataMode'
import { toUserMessage } from '@/lib/errors'
import { localDb } from '@/lib/localDb'
import { enqueueOfflineOp, isBrowserOnline } from '@/lib/offlineQueue'
import { notifyOfflineQueueChanged } from '@/lib/offlineSync'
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
    }) => {
      if (!user) throw new Error('尚未登入')
      if (formal && !isBrowserOnline()) {
        if (input.receiptFiles?.length) {
          throw new Error(
            '離線暫存支出不含照片；請先送出金額／項目，連線後再補傳憑證，或連線後再送。',
          )
        }
        enqueueOfflineOp({
          operationType: 'expense_report',
          payload: {
            userId: user.id,
            userName: user.name,
            organizationId: user.organizationId,
            siteId: input.siteId ?? null,
            temporaryLocationId: input.temporaryLocationId ?? null,
            misc: Boolean(input.misc),
            locationText: input.locationText ?? null,
            item: input.item,
            expenseCategoryId: input.expenseCategoryId ?? null,
            spentOn: input.spentOn ?? null,
            amount: input.amount,
            note: input.note ?? null,
          },
        })
        notifyOfflineQueueChanged()
        return {
          id: `pending-exp-${crypto.randomUUID()}`,
          organizationId: user.organizationId,
          siteId: input.misc ? null : (input.siteId ?? null),
          siteName: input.siteId ? '工地' : '未指定工地',
          locationText: input.locationText ?? null,
          item: input.item,
          expenseCategoryId: input.expenseCategoryId ?? null,
          spentOn: input.spentOn ?? new Date().toISOString().slice(0, 10),
          amount: input.amount,
          note: input.note ?? null,
          status: 'pending_review' as const,
          reportedBy: user.id,
          reportedByName: user.name,
          reportedAt: new Date().toISOString(),
        }
      }
      let receiptPhotoPath = input.receiptPhotoPath ?? null
      if (formal && input.receiptFiles?.length) {
        const paths: string[] = []
        for (const file of input.receiptFiles) {
          paths.push(
            await supabaseRepos.uploadReceiptPhoto({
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
      return formal
        ? supabaseRepos.createExpenseReport(user, payload)
        : localDb.createExpenseReport(user, payload)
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
    }) => {
      if (!user) throw new Error('尚未登入')
      if (formal && !isBrowserOnline()) {
        if (input.proofFiles?.length) {
          throw new Error(
            '離線狀態無法保存簽收；請連線後完成簽名並送出收款。',
          )
        }
        enqueueOfflineOp({
          operationType: 'cash_receipt',
          payload: {
            userId: user.id,
            userName: user.name,
            organizationId: user.organizationId,
            siteId: input.siteId ?? null,
            temporaryLocationId: input.temporaryLocationId ?? null,
            misc: Boolean(input.misc),
            locationText: input.locationText ?? null,
            amount: input.amount,
            sourceNote: input.sourceNote ?? null,
            receivedOn: input.receivedOn ?? null,
            quotationId: input.quotationId ?? null,
          },
        })
        notifyOfflineQueueChanged()
        return {
          id: `pending-rc-${crypto.randomUUID()}`,
          organizationId: user.organizationId,
          siteId: input.misc ? null : (input.siteId ?? null),
          siteName: input.misc ? '雜項（無工地）' : '工地',
          locationText: input.locationText ?? null,
          receivedOn: input.receivedOn ?? new Date().toISOString().slice(0, 10),
          amount: input.amount,
          sourceNote: input.sourceNote ?? null,
          status: 'pending_confirm' as const,
          reportedBy: user.id,
          reportedByName: user.name,
          reportedAt: new Date().toISOString(),
        }
      }
      let proofPhotoPath: string | null = null
      if (formal && input.proofFiles?.length) {
        proofPhotoPath = await supabaseRepos.uploadReceiptPhoto({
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
      return formal
        ? supabaseRepos.createCashReceipt(user, payload)
        : localDb.createCashReceipt(user, payload)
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
    }) => {
      if (!user) throw new Error('尚未登入')
      let receiptPhotoPath: string | null = null
      if (formal && input.receiptFiles?.length) {
        receiptPhotoPath = await supabaseRepos.uploadReceiptPhoto({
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
      return formal
        ? supabaseRepos.createEmployeeAdvance(user, payload)
        : localDb.createEmployeeAdvance(user, payload)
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
    receiptPaymentReady: !formal || (receiptsQuery.isSuccess && (!user || !isBossLike(user) || receiptLinksQuery.isSuccess)),
    advances: advancesQuery.data ?? [],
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
