import { signSiteMedia, usesR2Provider } from '@/lib/siteMedia'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { FieldFinanceDeleteButton } from '@/components/FieldFinanceDeleteButton'
import { ExpenseCategoryPicker } from '@/components/ExpenseCategoryPicker'
import { AccountingLocationPicker } from '@/components/AccountingLocationPicker'
import { ReceiptSignatureSheet } from '@/components/ReceiptSignatureSheet'
import {
  ADVANCE_STATUS_LABELS,
  sumAdvanceAmounts,
} from '@/domain/employeeAdvances'
import {
  RECEIPT_STATUS_LABELS,
  buildCashLedger,
  computeSiteReceiptProgress,
  filterCashLedger,
  pickAutoQuoteId,
  receiptConfirmOverContractWarning,
  sumAcceptedContractForSite,
  monthlyConfirmedFinance,
  summarizeLedger,
  pendingFinanceFilter,
  type LedgerEntryKind,
} from '@/domain/fieldFinance'
import { useFieldFinance } from '@/hooks/useFieldFinance'
import { useExpenseCategories } from '@/hooks/useExpenseCategories'
import { useTemporaryLocations } from '@/hooks/useTemporaryLocations'
import { useQuotes } from '@/hooks/useQuotes'
import { useSites } from '@/hooks/useSites'
import { useUser } from '@/hooks/useUser'
import { useWorkAction } from '@/hooks/useWorkAction'
import { hasFeature } from '@/domain/featureAccess'
import { toUserMessage } from '@/lib/errors'
import { isBossLike } from '@/domain/roleGroups'
import { selectAccountingSites } from '@/domain/siteStatus'
import type { SiteProject } from '@/domain/types'
import { belongsToSiteFinance, resolveSiteFinanceTarget } from '@/domain/siteFinanceScope'
import {
  downloadCashLedgerExcel,
  downloadCashLedgerPdf,
} from '@/lib/cashLedgerExport'
import { formatTaipei, taipeiDateString } from '@/lib/time'
import { supabase } from '@/lib/supabase'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { WorkIcon } from '@/components/WorkIcon'

function currentMonth(): string {
  return taipeiDateString().slice(0, 7)
}

export function ExpensesPage({ siteScope }: { siteScope?: SiteProject }) {
  const { user, isFormalMode: formal } = useUser()
  const canAccess = hasFeature(user, 'expenses')
  const { categories: expenseCategories, isLoading: categoriesLoading, error: categoriesError } = useExpenseCategories(user)
  const {
    temporaryLocations, isLoadingTemporaryLocations, temporaryLocationsError,
    upsertTemporaryLocation,
    isUpsertingTemporaryLocation,
    upsertTemporaryLocationError,
  } = useTemporaryLocations(user)
  const { sites, isLoading: sitesLoading, error: sitesError } = useSites()
  const openSites = useMemo(() => selectAccountingSites(sites), [sites])
  const scopeId = siteScope?.id
  const scopeValid = !siteScope || (Boolean(scopeId && siteScope.organizationId) && siteScope.organizationId === user?.organizationId)
  const scopeWritable = !siteScope || (scopeValid && !sitesLoading && !sitesError &&
    openSites.some(site => belongsToSiteFinance({ siteId: site.id, organizationId: site.organizationId }, siteScope)))
  const scopeLabel = siteScope?.name
  const exportName = siteScope ? `${scopeLabel}_收支簿` : '收支簿'
  const { quotes: allQuotes, isLoading: quotesLoading, listError: quotesError, refreshing: quotesRefreshing } = useQuotes(canAccess && scopeValid ? user?.id : undefined)
  const quotes = useMemo(() => siteScope
    ? (allQuotes ?? []).filter(q => belongsToSiteFinance({ siteId: q.projectId, organizationId: q.organizationId }, siteScope))
    : allQuotes, [allQuotes, siteScope])
  const {
    expenses, ledgerLoading, ledgerError, ledgerRefreshing, advancesLoading, advancesError, advancesRefreshing, receiptLinksError,
    receipts,
    receiptPaymentLinks,
    receiptPaymentReady,
    advances,
    createExpense,
    isCreatingExpense,
    createExpenseError,
    reviewExpense,
    cancelExpense,
    createReceipt,
    isCreatingReceipt,
    createReceiptError,
    confirmReceipt,
    confirmReceiptError,
    linkReceiptQuote,
    linkReceiptPayment,
    isLinkingReceiptPayment,
    voidLinkedReceiptPayment,
    isVoidingLinkedReceiptPayment,
    cancelReceipt,
    createAdvance,
    isCreatingAdvance,
    createAdvanceError,
    settleAdvances,
    isSettlingAdvances,
    settleAdvancesError,
  } = useFieldFinance(canAccess && scopeValid ? user?.id : undefined)

  const [expenseLocationChoice, setExpenseLocationChoice] = useState('')
  const [expenseNewLocationName, setExpenseNewLocationName] = useState('')
  const [receiptLocationChoice, setReceiptLocationChoice] = useState('')
  const [receiptNewLocationName, setReceiptNewLocationName] = useState('')
  const [expenseCategoryId, setExpenseCategoryId] = useState('')
  const [spentOn, setSpentOn] = useState(taipeiDateString())
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [receiptFiles, setReceiptFiles] = useState<File[]>([])
  const [isAdvanceExpense, setIsAdvanceExpense] = useState(false)
  const [receiptAmount, setReceiptAmount] = useState('')
  const [sourceNote, setSourceNote] = useState('')
  const [receivedOn, setReceivedOn] = useState(taipeiDateString())
  const [quotationId, setQuotationId] = useState('')
  const [proofFiles, setProofFiles] = useState<File[]>([])
  const [signatureOpen, setSignatureOpen] = useState(false)
  const [signaturePreviewUrl, setSignaturePreviewUrl] = useState<string | null>(null)
  const [selectedAdvanceIds, setSelectedAdvanceIds] = useState<string[]>([])
  const [settleNote, setSettleNote] = useState('')
  const [exporting, setExporting] = useState(false)
  const [viewingSignatureUrl, setViewingSignatureUrl] = useState<string | null>(null)
  const [viewingSignatureName, setViewingSignatureName] = useState('')
  const [loadingSignatureId, setLoadingSignatureId] = useState<string | null>(null)
  const [linkingReceiptId, setLinkingReceiptId] = useState<string | null>(null)
  const [paymentCandidates, setPaymentCandidates] = useState<Awaited<ReturnType<typeof supabaseRepos.listCustomerPayments>>>([])
  const [selectedPaymentId, setSelectedPaymentId] = useState('')
  const [linkMethod, setLinkMethod] = useState<'cash' | 'transfer' | 'check' | 'other'>('other')
  const [loadingPaymentCandidates, setLoadingPaymentCandidates] = useState(false)

  const [searchParams] = useSearchParams()
  const pendingType = searchParams.get('view') === 'pending' ? 'all' : searchParams.get('pending')
  const focus = searchParams.get('focus')
  const [submittingEntry, setSubmittingEntry] = useState(false)
  const entryLock = useRef(false)
  const [entryMessage, setEntryMessage] = useState('')
  const [entryError, setEntryError] = useState('')
  const review = useWorkAction()
  const ledgerReady = !ledgerLoading && !ledgerError
  const advancesReady = !advancesLoading && !advancesError
  const reviewBusy = review.running || ledgerRefreshing || !ledgerReady
  const settleBusy = review.running || advancesRefreshing || !advancesReady || isSettlingAdvances
  const locationLoading = sitesLoading || isLoadingTemporaryLocations
  const quoteSelectionBlocked = quotesLoading || quotesRefreshing || Boolean(quotesError)
  const [entryForm, setEntryForm] = useState<'expense' | 'receipt' | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(Boolean(siteScope))
  const [financeView, setFinanceView] = useState<'overview' | 'advances' | 'ledger'>('overview')
  const [filterMonth, setFilterMonth] = useState(() => siteScope ? '' : currentMonth())
  const [filterKind, setFilterKind] = useState<LedgerEntryKind | 'all'>('all')
  /** Default: hide voided (cancelled) rows — they are not registered. */
  const [filterStatus, setFilterStatus] = useState<string>('active')
  const [filterSiteId, setFilterSiteId] = useState<string>('all')
  const [progressSiteId, setProgressSiteId] = useState('')
  useEffect(() => {
    if (scopeId) return
    if (pendingType !== 'expense' && pendingType !== 'receipt' && pendingType !== 'all') return
    const filter = pendingFinanceFilter(pendingType)
    setFilterMonth(filter.month)
    setFilterKind(filter.kind)
    setFilterStatus(filter.status)
    setFilterSiteId(filter.siteId)
    setFinanceView('ledger')
    setDetailsOpen(true)
    const id = window.setTimeout(() => document.getElementById('ledger-detail')?.scrollIntoView({ block: 'start' }), 60)
    return () => window.clearTimeout(id)
  }, [pendingType, scopeId])
  useEffect(() => {
    if (scopeId) return
    if (focus !== 'expense' && focus !== 'receipt') return
    setFinanceView('overview')
    setEntryForm(focus)
    const id = window.setTimeout(() => document.getElementById(`report-${focus}`)?.scrollIntoView({ block: 'start' }), 60)
    return () => window.clearTimeout(id)
  }, [focus, scopeId])

  const receiptSelectedSite = scopeId ?? (receiptLocationChoice.startsWith('site:')
    ? receiptLocationChoice.slice(5)
    : '')
  const receiptIsMisc = !receiptSelectedSite
  const selectedExpenseCategory =
    expenseCategories.find((category) => category.id === expenseCategoryId) ?? null

  async function resolveLocationTarget(choice: string, newName: string) {
    if (siteScope) {
      if (sitesLoading || sitesError) throw new Error('工地尚未確認，請重新整理')
      return resolveSiteFinanceTarget(siteScope, sites, user?.organizationId)
    }
    if (choice.startsWith('site:')) {
      if (sitesLoading || sitesError || !openSites.some(site => site.id === choice.slice(5))) throw new Error('工地尚未確認，請重新選擇')
      return {
        siteId: choice.slice(5),
        temporaryLocationId: null as string | null,
        locationText: null as string | null,
      }
    }
    if (choice.startsWith('temp:')) {
      const id = choice.slice(5)
      const location = temporaryLocations.find((x) => x.id === id)
      if (!location || temporaryLocationsError || isLoadingTemporaryLocations) throw new Error('暫存地點尚未確認，請重新選擇')
      return {
        siteId: null as string | null,
        temporaryLocationId: id,
        locationText: location?.name ?? null,
      }
    }
    if (choice === 'new') {
      const location = await upsertTemporaryLocation(newName)
      if (location.mergedIntoSiteId) {
        return {
          siteId: location.mergedIntoSiteId,
          temporaryLocationId: null as string | null,
          locationText: null as string | null,
        }
      }
      return {
        siteId: null as string | null,
        temporaryLocationId: location.id,
        locationText: location.name,
      }
    }
    return {
      siteId: null as string | null,
      temporaryLocationId: null as string | null,
      locationText: null as string | null,
    }
  }

  const isBoss = isBossLike(user)

  const siteQuotes = useMemo(() => {
    if (receiptIsMisc || !receiptSelectedSite) return []
    return (quotes ?? []).filter(
      (q) =>
        q.projectId === receiptSelectedSite &&
        q.workflowStatus === 'accepted' &&
        !q.deletedAt,
    )
  }, [quotes, receiptSelectedSite, receiptIsMisc])

  useEffect(() => {
    if (receiptIsMisc) {
      setQuotationId('')
      return
    }
    const auto = pickAutoQuoteId(quotes ?? [], receiptSelectedSite)
    if (auto) setQuotationId(auto)
    else if (!siteQuotes.some((q) => q.id === quotationId)) setQuotationId('')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to site/quote list
  }, [receiptSelectedSite, receiptIsMisc, siteQuotes.map((q) => q.id).join('|')])

  const visibleExpenses = expenses.filter(e=>e.organizationId===user?.organizationId && (!siteScope || belongsToSiteFinance(e, siteScope)) && (isBoss || e.reportedBy===user?.id))
  const visibleReceipts = receipts.filter(e=>e.organizationId===user?.organizationId && (!siteScope || belongsToSiteFinance(e, siteScope)) && (isBoss || e.reportedBy===user?.id))
  const visibleAdvances = advances.filter(a=>a.organizationId===user?.organizationId && (!siteScope || belongsToSiteFinance(a, siteScope)) && (isBoss || a.employeeId===user?.id))
  const openAdvances = visibleAdvances.filter((a) => a.status === 'open')
  const selectedTotal = sumAdvanceAmounts(visibleAdvances, selectedAdvanceIds)

  const ledgerAll = useMemo(
    () =>
      buildCashLedger({
        expenses: visibleExpenses,
        receipts: visibleReceipts,
        expenseDate: (iso) => taipeiDateString(iso),
      }),
    [visibleExpenses, visibleReceipts],
  )

  const ledgerFiltered = useMemo(
    () =>
      filterCashLedger(ledgerAll, {
        month: filterMonth || null,
        kind: filterKind,
        status: filterStatus,
        siteId: scopeId ?? filterSiteId,
      }),
    [ledgerAll, filterMonth, filterKind, filterStatus, filterSiteId, scopeId],
  )

  const ledgerSummary = useMemo(
    () => siteScope ? summarizeLedger(ledgerAll) : monthlyConfirmedFinance(ledgerAll, currentMonth()),
    [ledgerAll, siteScope],
  )
  const pendingExpenses = visibleExpenses.filter(e => e.status === 'pending_review')
  const pendingReceipts = visibleReceipts.filter(r => r.status === 'pending_confirm')
  function showPending(kind: LedgerEntryKind | 'all') {
    const filter = pendingFinanceFilter(kind)
    setFilterMonth(filter.month)
    setFilterKind(filter.kind)
    setFilterStatus(filter.status)
    setFilterSiteId(filter.siteId)
    setFinanceView('ledger')
    setDetailsOpen(true)
    window.setTimeout(() => document.getElementById('ledger-detail')?.scrollIntoView({ block: 'start' }), 60)
  }

  const categorySummary = useMemo(() => {
    const totals = new Map<string, number>()
    for (const expense of visibleExpenses) {
      if (expense.status !== 'confirmed') continue
      const date = expense.spentOn || taipeiDateString(expense.reportedAt)
      if (filterMonth && !date.startsWith(filterMonth)) continue
      if (filterSiteId !== 'all' && (expense.siteId || '') !== filterSiteId) continue
      totals.set(expense.item, (totals.get(expense.item) ?? 0) + expense.amount)
    }
    return Array.from(totals.entries())
      .map(([name, total]) => ({
        name,
        icon: expenseCategories.find((category) => category.name === name)?.icon ?? null,
        total,
      }))
      .sort((a, b) => b.total - a.total)
  }, [visibleExpenses, filterMonth, filterSiteId, expenseCategories])

  const progressSite = scopeId ?? (progressSiteId && sites.some((s) => s.id === progressSiteId)
      ? progressSiteId
      : (openSites[0]?.id ?? sites[0]?.id ?? ''))
  const progressReceipts = siteScope ? visibleReceipts : receipts

  const siteProgress = useMemo(() => {
    if (!progressSite) return null
    return computeSiteReceiptProgress({
      siteId: progressSite,
      receipts: progressReceipts,
      contractAmount: sumAcceptedContractForSite(quotes ?? [], progressSite),
    })
  }, [progressSite, progressReceipts, quotes])

  const siteReceiptRows = useMemo(() => {
    if (!progressSite) return []
    return progressReceipts
      .filter((r) => r.siteId === progressSite && r.status !== 'cancelled')
      .sort((a, b) => {
        const sa = a.siteSequenceNo ?? 9999
        const sb = b.siteSequenceNo ?? 9999
        if (sa !== sb) return sa - sb
        return a.receivedOn.localeCompare(b.receivedOn)
      })
  }, [progressReceipts, progressSite])

  const linkByReceipt = new Map(receiptPaymentLinks.map((link) => [link.receiptId, link]))

  async function openPaymentLink(receipt: typeof receipts[number]) {
    if (!receipt.quotationId || receipt.status !== 'confirmed') return
    setLoadingPaymentCandidates(true)
    try {
      const payments = await supabaseRepos.listCustomerPayments(receipt.quotationId)
      const claimed = new Set(receiptPaymentLinks.map((link) => link.paymentId))
      setPaymentCandidates(payments.filter(
        (payment) => payment.status === 'confirmed' && payment.amount === receipt.amount && !claimed.has(payment.id),
      ))
      setSelectedPaymentId('')
      setLinkingReceiptId(receipt.id)
    } catch (error) {
      window.alert((error as Error).message)
    } finally {
      setLoadingPaymentCandidates(false)
    }
  }

  async function submitPaymentLink(receipt: typeof receipts[number]) {
    if (!window.confirm(selectedPaymentId
      ? '確定將此筆現場收款關聯到選擇的既有帳務收款？不會新增現金。'
      : '確定為此筆已確認現場收款建立一筆對應帳務收款？這是同一筆現金，不會再次計入收支簿。')) return
    try {
      await linkReceiptPayment({ receiptId: receipt.id, paymentId: selectedPaymentId || null, method: linkMethod })
      setLinkingReceiptId(null)
      setPaymentCandidates([])
      setSelectedPaymentId('')
    } catch (error) {
      window.alert((error as Error).message)
    }
  }

  function toggleAdvance(id: string) {
    setSelectedAdvanceIds((prev) => prev.includes(id) ? [] : [id])
  }

  async function openReceiptSignature(receipt: typeof receipts[number]) {
    if (!receipt.proofPhotoPath) return
    if (!supabase) {
      window.alert('尚未設定 Supabase，無法查看簽收')
      return
    }
    setLoadingSignatureId(receipt.id)
    try {
      if (usesR2Provider(receipt.proofPhotoPath)) {
        const signed = await signSiteMedia(supabase, [receipt.proofPhotoPath], 300)
        const url = signed.get(receipt.proofPhotoPath)
        if (!url) throw new Error('無法取得簽收圖片')
        setViewingSignatureUrl(url)
        setViewingSignatureName(receipt.reportedByName || '收款人')
        return
      }
      const { data, error } = await supabase.storage
        .from('site-photos')
        .createSignedUrl(receipt.proofPhotoPath, 300)
      if (error || !data?.signedUrl) {
        throw error ?? new Error('無法取得簽收圖片')
      }
      setViewingSignatureUrl(data.signedUrl)
      setViewingSignatureName(receipt.reportedByName || '收款人')
    } catch (error) {
      window.alert((error as Error).message || '無法查看簽收')
    } finally {
      setLoadingSignatureId(null)
    }
  }

  async function onConfirmReceipt(id: string) {
    const row = (siteScope ? visibleReceipts : receipts).find((r) => r.id === id)
    if (!row) return
    if (reviewBusy || !isBoss || row.status !== 'pending_confirm' && row.status !== 'returned') return
    if (row.siteId && quoteSelectionBlocked) { await review.run(async()=>{throw new Error('工地報價尚未確認，請重新整理後再確認收款')});return }
    if (row.siteId) {
      const contract = sumAcceptedContractForSite(quotes ?? [], row.siteId)
      const already = progressReceipts
        .filter((r) => r.siteId === row.siteId && r.status === 'confirmed')
        .reduce((s, r) => s + r.amount, 0)
      const warn = receiptConfirmOverContractWarning({
        contractAmount: contract,
        alreadyConfirmedTotal: already,
        confirmingAmount: row.amount,
      })
      if (warn && !window.confirm(`${warn}\n\n仍要確認嗎？`)) return
    }
    await review.run(async()=>{ await confirmReceipt({ id, decision: 'confirm' }); return '收款已確認' })
  }

  async function exportExcel() {
    if (!ledgerReady || reviewBusy || exporting) return
    await review.run(async()=>{ downloadCashLedgerExcel(ledgerFiltered, `${exportName}_${filterMonth || '全部'}`, {
      title: exportName,
      periodLabel: filterMonth ? `${filterMonth}（篩選結果）` : '全部期間',
    }); return '收支簿已下載' })
  }

  async function exportPdf() {
    if (!ledgerReady || reviewBusy || exporting) return
    setExporting(true)
    try {
      await downloadCashLedgerPdf(
        ledgerFiltered,
        `${exportName}_${filterMonth || '全部'}`,
        {
          title: exportName,
          periodLabel: filterMonth ? `${filterMonth}（篩選結果）` : '全部期間',
          generatedAtLabel: formatTaipei(new Date(), 'yyyy/MM/dd HH:mm'),
        },
      )
    } catch(error) { setEntryError(toUserMessage(error, '匯出 PDF 失敗')) } finally {
      setExporting(false)
    }
  }

  if (!canAccess) return <section className="panel stack"><strong>收支與核銷</strong><p role="alert">目前沒有收支功能權限。</p><Link to="/">返回首頁</Link></section>

  if (!scopeValid) return <section className="panel stack"><p role="alert">找不到工地或無權存取帳務。</p></section>

  return (
    <div className="stack fade-up workspace-finance-page">
      {entryMessage && <p role="status" className="operation-feedback is-success">{entryMessage}</p>}
      {entryError && <p role="alert" className="operation-feedback is-error">{entryError}</p>}
      {review.message && <p role="status" className="operation-feedback is-success">{review.message}</p>}
      {review.error && <p role="alert" className="operation-feedback is-error">{review.error}</p>}
      {entryForm || financeView !== 'overview' ? <div className="workspace-page-heading"><button type="button" className="btn btn-ghost workspace-return" disabled={submittingEntry} onClick={() => {setEntryForm(null);setFinanceView('overview');if(siteScope){setFilterMonth('');setFilterKind('all');setFilterStatus('active');setDetailsOpen(true)}}}>{siteScope ? '← 返回工地帳務' : '← 返回收支'}</button></div> : null}
      <div className="stack workspace-site-tab-content" hidden={entryForm !== null || financeView !== 'overview'}>
      {!siteScope && <div className="workspace-site-hero stack">
        <h1>收支與核銷</h1>
      </div>}
      <section className="panel stack">
        <div className="row between"><h2 className="workspace-section-title">{siteScope ? '工地累計收支' : '本月摘要'}</h2>{!siteScope && <span className="muted">{currentMonth().replace('-', ' 年 ')} 月</span>}</div>
        <div className="workspace-finance-metrics">
          <div><span><WorkIcon name="income" />收款</span><strong>{ledgerReady ? `NT$ ${ledgerSummary.receiptTotal.toLocaleString()}` : '—'}</strong></div>
          <div><span><WorkIcon name="expense" />支出</span><strong>{ledgerReady ? `NT$ ${ledgerSummary.expenseTotal.toLocaleString()}` : '—'}</strong></div>
          <div><span><WorkIcon name="wallet" />淨額</span><strong>{ledgerReady ? `NT$ ${ledgerSummary.net.toLocaleString()}` : '—'}</strong></div>
        </div>
        {ledgerError ? <p role="alert" className="operation-feedback is-error">{ledgerError.message}，請重新整理。</p> : ledgerLoading ? <p role="status" className="muted">讀取收支中…</p> : <small className="muted">僅計入已確認收支</small>}
      </section>
      {siteScope && !scopeWritable && <p role="status" className="muted">{sitesLoading ? '確認工地狀態中…' : sitesError ? '暫時無法確認工地，請重新整理。' : '此工地目前不可登記新帳務。'}</p>}
      <div className="workspace-shortcuts workspace-finance-actions">
        <button type="button" disabled={submittingEntry || !scopeWritable} onClick={() => setEntryForm('expense')}><WorkIcon name="expense" />回報支出</button>
        <button type="button" disabled={submittingEntry || !scopeWritable} onClick={() => setEntryForm('receipt')}><WorkIcon name="income" />回報收款</button>
      </div>
      <section className="panel workspace-finance-pending">
        <button type="button" className="workspace-finance-row" onClick={() => showPending('expense')}><WorkIcon name="checklist" /><span>待審核支出</span><strong>{ledgerReady ? `${pendingExpenses.length} 筆` : '—'}</strong><WorkIcon name="chevron" /></button>
        <button type="button" className="workspace-finance-row" onClick={() => showPending('receipt')}><WorkIcon name="wallet" /><span>待確認收款</span><strong>{ledgerReady ? `${pendingReceipts.length} 筆` : '—'}</strong><WorkIcon name="chevron" /></button>
        <button type="button" className="workspace-finance-row" onClick={() => setFinanceView('advances')}><WorkIcon name="document" /><span>{isBoss ? '待核銷代墊' : '我的待核銷代墊'}</span><strong>{advancesReady ? `${openAdvances.length} 筆` : '—'}</strong><WorkIcon name="chevron" /></button>
      </section>
      {!siteScope && <section className="panel stack">
        <div className="row between"><h2 className="workspace-section-title">最近收支紀錄</h2><button className="btn btn-ghost" type="button" onClick={() => {setFinanceView('ledger'); setDetailsOpen(true)}}>篩選／匯出</button></div>
        {!ledgerReady ? <div className="empty">尚未確認收支資料</div> : ledgerAll.filter(row => row.status !== 'cancelled').length === 0 ? <div className="empty">尚無收支紀錄</div> : ledgerAll.filter(row => row.status !== 'cancelled').slice(0, 5).map(row => (
          <div key={row.id} className="workspace-finance-recent">
            <span className="workspace-menu-icon"><WorkIcon name={row.kind === 'receipt' ? 'income' : 'expense'} /></span>
            <div><strong>{row.item}</strong><small>{row.date} · {row.siteName || '未指定工地'} · {row.statusLabel}</small></div>
            <strong className={row.kind === 'receipt' ? 'is-receipt' : 'is-expense'}>{row.kind === 'receipt' ? '+' : '−'} NT$ {row.amount.toLocaleString()}</strong>
          </div>
        ))}
      </section>}
      </div>
      <section id="report-expense" className="panel stack" hidden={entryForm !== 'expense'} style={{ display: entryForm === 'expense' ? undefined : 'none' }}>
        <h2 className="workspace-section-title">回報支出</h2>
        {categoriesError ? <p role="alert" className="operation-feedback is-error">{categoriesError.message}，請重新整理。</p> : categoriesLoading ? <p role="status">讀取支出分類中…</p> : null}
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (!scopeWritable || !selectedExpenseCategory || categoriesLoading || categoriesError || entryLock.current) return
            const form = e.currentTarget
            setEntryError(''); setEntryMessage('')
            if (!Number.isFinite(Number(amount)) || Number(amount)<=0) {setEntryError('請輸入正確支出金額');return}
            entryLock.current = true
            setSubmittingEntry(true)
            void runOnlineOperation(async (assertConnected) => {
              const target = await resolveLocationTarget(
                expenseLocationChoice,
                expenseNewLocationName,
              )
              assertConnected()
              const resetForm = () => {
                setAmount('')
                setSpentOn(taipeiDateString())
                setNote('')
                setReceiptFiles([])
                setExpenseCategoryId('')
                setIsAdvanceExpense(false)
                setExpenseLocationChoice('')
                setExpenseNewLocationName('')
              }

              if (isAdvanceExpense) {
                await createAdvance({
                  assertConnected,
                  siteId: target.siteId,
                  temporaryLocationId: target.temporaryLocationId,
                  misc: !target.siteId,
                  locationText: target.locationText,
                  item: selectedExpenseCategory.name,
                  amount: Number(amount) || 0,
                  note,
                  receiptFiles,
                })
                resetForm(); form.reset(); setEntryMessage('代墊已登記，等待核銷');setEntryForm(null)
                return
              }

              const created = await createExpense({
                  assertConnected,
                siteId: target.siteId,
                temporaryLocationId: target.temporaryLocationId,
                misc: !target.siteId,
                locationText: target.locationText,
                item: selectedExpenseCategory.name,
                expenseCategoryId: selectedExpenseCategory.id,
                spentOn,
                amount: Number(amount) || 0,
                note,
                receiptFiles,
              })
              resetForm(); form.reset(); setEntryMessage(created.status==='confirmed'?'支出已登記並確認':'支出已送出，等待審核');setEntryForm(null)
            }).catch((error) => setEntryError(toUserMessage(error, '支出登記失敗'))).finally(() => { entryLock.current = false; setSubmittingEntry(false) })
          }}
        >
          {siteScope ? <p className="muted">工地：<strong>{scopeLabel}</strong></p> : <>
            {(sitesError || temporaryLocationsError) && <p role="alert" className="operation-feedback is-error">{(sitesError || temporaryLocationsError)?.message}；可登記未指定地點，其他地點請確認後再選擇。</p>}
            <AccountingLocationPicker
              sites={openSites}
              temporaryLocations={temporaryLocations}
              value={expenseLocationChoice}
              onChange={setExpenseLocationChoice}
              newLocationName={expenseNewLocationName}
              onNewLocationNameChange={setExpenseNewLocationName}
              disabled={isUpsertingTemporaryLocation || submittingEntry || locationLoading}
            />
          </>}
          <div className="expense-category-section stack">
            <div>
              <strong className="expense-category-title">選擇支出項目</strong>
              <p className="muted expense-category-subtitle">
                點一下分類卡片即可選擇。
              </p>
            </div>
            <ExpenseCategoryPicker
              categories={expenseCategories}
              value={expenseCategoryId}
              onChange={setExpenseCategoryId}
              compact
            />
          </div>
          <label className={`advance-toggle${isAdvanceExpense ? ' is-checked' : ''}`}>
            <input
              type="checkbox"
              checked={isAdvanceExpense}
              onChange={(e) => setIsAdvanceExpense(e.target.checked)}
            />
            <span className="advance-toggle-check" aria-hidden="true">✓</span>
            <span>
              <strong>這筆是我先代墊</strong>
              <small>勾選後會登記到我的代墊，等待老闆核銷。</small>
            </span>
          </label>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="exp-date">支出日期</label>
              <input
                id="exp-date"
                type="date"
                value={spentOn}
                onChange={(e) => setSpentOn(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="exp-amt">金額</label>
              <input
                id="exp-amt"
                type="number"
                min="1"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="exp-note">備註</label>
            <input
              id="exp-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="exp-receipts">收據／憑證照片</label>
            <input
              id="exp-receipts"
              type="file"
              accept="image/*"
              multiple
              onChange={(e) =>
                setReceiptFiles(Array.from(e.target.files ?? []))
              }
            />
          </div>
          {isAdvanceExpense && createAdvanceError ? (
            <p style={{ color: 'var(--danger)', margin: 0 }}>
              {(createAdvanceError as Error).message}
            </p>
          ) : !isAdvanceExpense && createExpenseError ? (
            <p style={{ color: 'var(--danger)', margin: 0 }}>
              {(createExpenseError as Error).message}
            </p>
          ) : null}
          <button
            className="btn btn-steel"
            type="submit"
            disabled={!scopeWritable || submittingEntry || categoriesLoading || Boolean(categoriesError) || (isAdvanceExpense ? isCreatingAdvance : isCreatingExpense) || !selectedExpenseCategory}
          >
            {isAdvanceExpense
              ? isCreatingAdvance
                ? '登記中…'
                : '登記代墊'
              : isCreatingExpense
                ? '送出中…'
                : '送出待審核'}
          </button>
        </form>
      </section>

      <section id="report-receipt" className="panel stack" hidden={entryForm !== 'receipt'} style={{ display: entryForm === 'receipt' ? undefined : 'none' }}>
        <h2 className="workspace-section-title">回報收款</h2>
        {receiptSelectedSite && quoteSelectionBlocked && <p role={quotesError ? 'alert' : 'status'} className="operation-feedback">{quotesError ? '無法核對工地報價，請重新整理。' : '讀取工地報價中…'}</p>}
        <p className="muted" style={{ margin: 0 }}>
          填金額與日期即可；不一定要有報價。單一已接受報價會自動帶入。
        </p>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (!scopeWritable || entryLock.current || (receiptSelectedSite && quoteSelectionBlocked)) return
            const form = e.currentTarget
            setEntryError('');setEntryMessage('')
            if (!Number.isFinite(Number(receiptAmount)) || Number(receiptAmount)<=0) {setEntryError('請輸入正確收款金額');return}
            entryLock.current = true
            setSubmittingEntry(true)
            void runOnlineOperation(async (assertConnected) => {
              const target = await resolveLocationTarget(
                receiptLocationChoice,
                receiptNewLocationName,
              )
              assertConnected()
              await createReceipt({
                  assertConnected,
                siteId: target.siteId,
                temporaryLocationId: target.temporaryLocationId,
                misc: !target.siteId,
                locationText: target.locationText,
                amount: Number(receiptAmount) || 0,
                sourceNote,
                receivedOn,
                quotationId: target.siteId && siteQuotes.some(q=>q.id===quotationId && q.projectId===target.siteId) ? quotationId : null,
                proofFiles,
              })
              setReceiptAmount('')
              setSourceNote('')
              setReceivedOn(taipeiDateString())
              setProofFiles([])
              if (signaturePreviewUrl) URL.revokeObjectURL(signaturePreviewUrl)
              setSignaturePreviewUrl(null)
              setReceiptLocationChoice('')
              setReceiptNewLocationName(''); setQuotationId(siteScope ? pickAutoQuoteId(quotes ?? [], siteScope.id) || '' : ''); form.reset();setEntryMessage('收款已送出，等待確認');setEntryForm(null)
            }).catch((error) => setEntryError(toUserMessage(error, '收款登記失敗'))).finally(() => { entryLock.current = false; setSubmittingEntry(false) })
          }}
        >
          {siteScope ? <p className="muted">工地：<strong>{scopeLabel}</strong></p> : <>
            {(sitesError || temporaryLocationsError) && <p role="alert" className="operation-feedback is-error">{(sitesError || temporaryLocationsError)?.message}；可登記未指定地點，其他地點請確認後再選擇。</p>}
            <AccountingLocationPicker
              sites={openSites}
              temporaryLocations={temporaryLocations}
              value={receiptLocationChoice}
              onChange={setReceiptLocationChoice}
              newLocationName={receiptNewLocationName}
              onNewLocationNameChange={setReceiptNewLocationName}
              disabled={isUpsertingTemporaryLocation || submittingEntry || locationLoading}
            />
          </>}
          <div className="grid-2">
            <div className="field">
              <label htmlFor="rc-on">收款日期</label>
              <input
                id="rc-on"
                type="date"
                value={receivedOn}
                onChange={(e) => setReceivedOn(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="rc-amt">收到金額</label>
              <input
                id="rc-amt"
                type="number"
                min="1"
                value={receiptAmount}
                onChange={(e) => setReceiptAmount(e.target.value)}
                required
              />
            </div>
          </div>
          {!receiptIsMisc ? (
            <div className="field">
              <label htmlFor="rc-quote">關聯報價（選填）</label>
              <select
                id="rc-quote"
                value={quotationId}
                onChange={(e) => setQuotationId(e.target.value)}
              >
                <option value="">不關聯（可後補）</option>
                {siteQuotes.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.quoteNumber} · {q.title} · NT$
                    {Number(q.amountAfterTax || 0).toLocaleString()}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="rc-src">備註（口頭約定等）</label>
            <input
              id="rc-src"
              value={sourceNote}
              onChange={(e) => setSourceNote(e.target.value)}
              placeholder="例如：先收三萬"
            />
          </div>
          <div className="field">
            <label>簽收</label>
            <button
              type="button"
              className={`signature-trigger${proofFiles.length > 0 ? ' is-signed' : ''}`}
              onClick={() => setSignatureOpen(true)}
            >
              <span>
                <strong>{proofFiles.length > 0 ? '已完成簽收' : '點選開啟簽名'}</strong>
                <small>
                  {proofFiles.length > 0
                    ? '可點擊重新簽名'
                    : '簽名確認後會回到此頁，再送出待確認'}
                </small>
              </span>
              <span className="signature-trigger-status">
                {proofFiles.length > 0 ? '✓' : '✍'}
              </span>
            </button>
            {signaturePreviewUrl ? (
              <div className="signature-preview">
                <img src={signaturePreviewUrl} alt="簽收預覽" />
              </div>
            ) : null}
          </div>
          {upsertTemporaryLocationError ? (
            <p style={{ color: 'var(--danger)', margin: 0 }}>
              {(upsertTemporaryLocationError as Error).message}
            </p>
          ) : null}
          {createReceiptError ? (
            <p style={{ color: 'var(--danger)', margin: 0 }}>
              {(createReceiptError as Error).message}
            </p>
          ) : null}
          <button
            className="btn btn-steel"
            type="submit"
            disabled={!scopeWritable || submittingEntry || isCreatingReceipt || isUpsertingTemporaryLocation || Boolean(receiptSelectedSite && quoteSelectionBlocked)}
          >
            {submittingEntry || isCreatingReceipt ? '送出中…' : '送出待確認'}
          </button>
        </form>
      </section>
      <div className="stack workspace-site-tab-content" hidden={entryForm !== null || financeView !== 'advances'}>
      <section id="finance-advances" className="panel stack">
        <strong>{isBoss ? '代墊核銷' : '我的代墊'}</strong>
        {advancesError ? <p role="alert" className="operation-feedback is-error">{advancesError.message}，請重新整理。</p> : advancesLoading ? <p role="status">載入代墊中…</p> : visibleAdvances.length === 0 ? (
          <div className="empty">尚無代墊紀錄</div>
        ) : (
          <>
            {isBoss && openAdvances.length > 0 ? (
              <div className="stack" style={{ gap: 8 }}>
                <p style={{ margin: 0 }}>
                  本次核銷 {selectedAdvanceIds.length} 筆 · NT$
                  {selectedTotal.toLocaleString()}
                </p>
                <div className="field">
                  <label htmlFor="settle-note">核銷備註</label>
                  <input
                    id="settle-note"
                    value={settleNote}
                    onChange={(e) => setSettleNote(e.target.value)}
                  />
                </div>
                {settleAdvancesError ? (
                  <p style={{ color: 'var(--danger)', margin: 0 }}>
                    {(settleAdvancesError as Error).message}
                  </p>
                ) : null}
                <button
                  type="button"
                  className="btn btn-steel"
                  disabled={
                    settleBusy || selectedAdvanceIds.length !== 1
                  }
                  onClick={() => {
                    const advance = openAdvances.find(a => a.id === selectedAdvanceIds[0])
                    if (settleBusy || !advance || selectedAdvanceIds.length !== 1) return
                    if (!window.confirm(`確認已歸還 ${advance.employeeName} NT$${advance.amount.toLocaleString()}，並核銷「${advance.item}」？`)) return
                    void review.run(async()=>{
                      await settleAdvances({advanceIds:[advance.id],note:settleNote||null})
                      setSelectedAdvanceIds([]);setSettleNote('')
                      return '已確認還款並完成核銷'
                    })
                  }}
                >
                  {isSettlingAdvances
                    ? '核銷中…'
                    : `確認已還款並核銷 NT$${selectedTotal.toLocaleString()}`}
                </button>
              </div>
            ) : null}
            {visibleAdvances.map((a) => (
              <div key={a.id} className="site-link stack">
                <div className="row between" style={{ alignItems: 'flex-start' }}>
                  <div className="stack" style={{ gap: 4 }}>
                    {isBoss && a.status === 'open' ? (
                      <label
                        className="row"
                        style={{ gap: 8, alignItems: 'center' }}
                      >
                        <input
                          type="radio"
                          name="advance-to-settle"
                          disabled={settleBusy}
                          checked={selectedAdvanceIds.includes(a.id)}
                          onChange={() => toggleAdvance(a.id)}
                        />
                        <strong>
                          {a.employeeName} · {a.item} · NT$
                          {a.amount.toLocaleString()}
                        </strong>
                      </label>
                    ) : (
                      <strong>
                        {a.employeeName} · {a.item} · NT$
                        {a.amount.toLocaleString()}
                      </strong>
                    )}
                    <p style={{ margin: 0 }}>
                      {a.siteId ? a.siteName : '未指定工地'}
                      {a.locationText ? `（${a.locationText}）` : ''} ·{' '}
                      {formatTaipei(a.reportedAt, 'MM/dd HH:mm')}
                      {a.note ? ` · ${a.note}` : ''}
                    </p>
                  </div>
                  <span className={`badge ${a.status === 'cancelled' ? 'cancel' : a.status === 'open' ? 'pending' : 'ok'}`}>{ADVANCE_STATUS_LABELS[a.status]}</span>
                </div>
                {isBoss ? <FieldFinanceDeleteButton kind="advance" recordId={a.id} disabled={settleBusy} /> : null}
              </div>
            ))}
          </>
        )}
      </section>
      </div>
      <div className="stack workspace-site-tab-content" hidden={entryForm !== null || (financeView !== 'ledger' && !(siteScope && financeView === 'overview'))}>
      {ledgerError ? <p role="alert" className="operation-feedback is-error">{ledgerError.message}，請重新整理。</p> : ledgerLoading ? <p role="status" className="empty">載入收支明細中…</p> : <details id="finance-details" className="panel" open={detailsOpen} onToggle={e => setDetailsOpen(e.currentTarget.open)}>
        <summary className="finance-details-toggle">明細與匯出</summary>
        <div className="stack" style={{ marginTop: 16 }}>
      {isBoss && !quoteSelectionBlocked && progressSite ? (
        <section className="panel stack">
          <strong>工地收款進度</strong>
          {!siteScope && <div className="field">
            <label htmlFor="prog-site">工地</label>
            <select
              id="prog-site"
              value={progressSite}
              onChange={(e) => setProgressSiteId(e.target.value)}
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>}
          {siteProgress ? (
            <div className="grid-2">
              <div className="site-link">
                <p>累計已收（已確認）</p>
                <h3>NT${siteProgress.confirmedTotal.toLocaleString()}</h3>
              </div>
              <div className="site-link">
                <p>待確認</p>
                <h3>NT${siteProgress.pendingTotal.toLocaleString()}</h3>
              </div>
              {siteProgress.contractAmount > 0 ? (
                <>
                  <div className="site-link">
                    <p>合約總額</p>
                    <h3>NT${siteProgress.contractAmount.toLocaleString()}</h3>
                  </div>
                  <div className="site-link">
                    <p>
                      尚欠／進度
                      {siteProgress.overReceived ? '（超收）' : ''}
                    </p>
                    <h3>
                      NT$
                      {(siteProgress.remaining ?? 0).toLocaleString()} ·{' '}
                      {siteProgress.progressPct ?? 0}%
                    </h3>
                  </div>
                </>
              ) : (
                <div className="site-link">
                  <p>合約</p>
                  <h3>尚未有已接受報價</h3>
                </div>
              )}
            </div>
          ) : null}
          <p className="muted" style={{ margin: 0 }}>
            下一次確認將為第 {siteProgress?.nextSequence ?? 1} 次（以工地連續編號）
          </p>
          {!siteScope && (siteReceiptRows.length === 0 ? (
            <div className="empty">此工地尚無收款</div>
          ) : (
            siteReceiptRows.map((r) => (
              <div key={r.id} className="site-link">
                <strong>
                  {r.siteSequenceNo != null
                    ? `第 ${r.siteSequenceNo} 次`
                    : '待確認'}{' '}
                  · NT${r.amount.toLocaleString()} ·{' '}
                  {RECEIPT_STATUS_LABELS[r.status]}
                </strong>
                <p style={{ margin: 0 }}>
                  {r.receivedOn} · {r.reportedByName}
                  {r.sourceNote ? ` · ${r.sourceNote}` : ''}
                  {isBoss && r.quotationId && r.status === 'confirmed'
                    ? (linkByReceipt.has(r.id) ? ' · 已關聯帳務' : ' · 待關聯帳務')
                    : ''}
                </p>
                {isBoss && r.quotationId ? <Link to={`/quotes/${r.quotationId}`}>查看報價帳務</Link> : null}
              </div>
            ))
          ))}
        </section>
      ) : null}

      <section className="panel stack">
        <strong>篩選／匯出</strong>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="led-month">月份</label>
            <input
              id="led-month"
              type="month"
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="led-kind">類型</label>
            <select
              id="led-kind"
              value={filterKind}
              onChange={(e) =>
                setFilterKind(e.target.value as LedgerEntryKind | 'all')
              }
            >
              <option value="all">全部</option>
              <option value="expense">支出</option>
              <option value="receipt">收款</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="led-status">狀態</label>
            <select
              id="led-status"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
            >
              <option value="active">進行中（不含作廢）</option>
              <option value="pending">待處理（待審核＋待確認）</option>
              <option value="pending_review">支出待審核</option>
              <option value="pending_confirm">收款待確認</option>
              <option value="confirmed">已確認</option>
              <option value="returned">退回修改</option>
              <option value="cancelled">已取消（作廢）</option>
              <option value="all">全部（含作廢）</option>
            </select>
          </div>
          {!siteScope && <div className="field">
            <label htmlFor="led-site">工地</label>
            <select
              id="led-site"
              value={filterSiteId}
              onChange={(e) => setFilterSiteId(e.target.value)}
            >
              <option value="all">全部工地</option>
              <option value="">未關聯工地</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>}
        </div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setFilterMonth(currentMonth())}
          >
            回到本月
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setFilterMonth('')}
          >
            全部期間
          </button>
          <button type="button" className="btn btn-steel" disabled={reviewBusy || exporting} onClick={() => void exportExcel()}>
            匯出 Excel
          </button>
          <button
            type="button"
            className="btn btn-steel"
            disabled={reviewBusy || exporting}
            onClick={() => void exportPdf()}
          >
            {exporting ? '匯出中…' : '匯出 PDF'}
          </button>
        </div>
      </section>

      <section id="ledger-detail" className="panel stack">
        <strong>明細</strong>
        {confirmReceiptError ? (
          <p style={{ color: 'var(--danger)', margin: 0 }}>
            {(confirmReceiptError as Error).message}
          </p>
        ) : null}
        {ledgerFiltered.length === 0 ? (
          <div className="empty">此篩選無明細</div>
        ) : (
          ledgerFiltered.map((row) => {
            const isExpense = row.kind === 'expense'
            const rawId = row.id.replace(/^(exp|rc):/, '')
            const exp = isExpense
              ? visibleExpenses.find((e) => e.id === rawId)
              : null
            const rc = !isExpense
              ? visibleReceipts.find((r) => r.id === rawId)
              : null
            return (
              <div key={row.id} className="site-link stack">
                <div className="row between" style={{ alignItems: 'flex-start' }}>
                  <div className="stack" style={{ gap: 4 }}>
                    <strong>
                      {isExpense ? '支出' : '收款'} · {row.item}
                      {row.sequenceLabel ? ` · ${row.sequenceLabel}` : ''} · NT$
                      {row.amount.toLocaleString()}
                    </strong>
                    <p style={{ margin: 0 }}>
                      {row.date} · {row.siteName} · {row.reportedByName}
                      {row.hasProof ? (isExpense ? ' · 有憑證' : '') : ''}
                      {rc?.quotationId ? ' · 已關聯報價' : ''}
                    </p>
                  </div>
                  <span className={`badge ${(exp?.status ?? rc?.status)?.includes('pending') ? 'pending' : (exp?.status ?? rc?.status) === 'returned' ? 'danger' : (exp?.status ?? rc?.status) === 'cancelled' ? 'cancel' : 'ok'}`}>{row.statusLabel}</span>
                </div>
                {isBoss && exp?.status === 'pending_review' ? (
                  <div className="finance-actions">
                    <button
                      className="btn btn-ghost"
                      type="button"
                      disabled={reviewBusy}
                      onClick={()=>{if(!reviewBusy) void review.run(async()=>{await reviewExpense({id:exp.id,decision:'return',note:'請補資料'});return '支出已退回'})}}
                    >
                      退回修改
                    </button>
                    <button
                      className="btn btn-primary"
                      type="button"
                      disabled={reviewBusy}
                      onClick={()=>{if(!reviewBusy) void review.run(async()=>{await reviewExpense({id:exp.id,decision:'confirm'});return '支出已確認'})}}
                    >
                      確認
                    </button>
                  </div>
                ) : null}
                {rc?.proofPhotoPath ? (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={loadingSignatureId === rc.id}
                    onClick={() => void openReceiptSignature(rc)}
                  >
                    {loadingSignatureId === rc.id ? '載入簽收中…' : '查看簽收'}
                  </button>
                ) : null}
                {isBoss && rc?.status === 'pending_confirm' ? (
                  <div className="finance-actions">
                    <button
                      className="btn btn-ghost"
                      type="button"
                      disabled={reviewBusy}
                      onClick={()=>{if(!reviewBusy) void review.run(async()=>{await confirmReceipt({id:rc.id,decision:'return',note:'請補證明'});return '收款已退回'})}}
                    >
                      退回修改
                    </button>
                    <button
                      className="btn btn-primary"
                      type="button"
                      disabled={reviewBusy || Boolean(rc.siteId && quoteSelectionBlocked)}
                      onClick={() => void onConfirmReceipt(rc.id)}
                    >
                      確認收款
                    </button>
                  </div>
                ) : null}
                {isBoss && rc && !rc.quotationId && rc.siteId ? (
                  <div className="field">
                    <label htmlFor={`link-q-${rc.id}`}>後補關聯報價</label>
                    <select
                      id={`link-q-${rc.id}`}
                      value=""
                      disabled={reviewBusy || quoteSelectionBlocked}
                      onChange={(e) => {
                        const v = e.target.value
                        if (!v || reviewBusy || quoteSelectionBlocked) return
                        void review.run(async()=>{await linkReceiptQuote({id:rc.id,quotationId:v});return '報價已關聯'})
                      }}
                    >
                      <option value="">選擇報價…</option>
                      {(quotes ?? [])
                        .filter(
                          (q) =>
                            q.projectId === rc.siteId &&
                            q.workflowStatus === 'accepted' &&
                            !q.deletedAt,
                        )
                        .map((q) => (
                          <option key={q.id} value={q.id}>
                            {q.quoteNumber} · {q.title} · NT$
                            {Number(q.amountAfterTax || 0).toLocaleString()}
                          </option>
                        ))}
                    </select>
                  </div>
                ) : null}
                {isBoss && rc?.quotationId && rc.status === 'confirmed' ? (
                  <div className="stack" style={{ gap: 8 }}>
                    <Link className="btn btn-ghost" to={`/quotes/${rc.quotationId}`}>查看報價帳務</Link>
                    {!formal ? <p className="muted">正式帳務收款關聯需連線正式資料服務，本機預覽不執行。</p> : receiptLinksError ? <p role="alert">{receiptLinksError.message}</p> : linkByReceipt.has(rc.id) ? (
                      <p className="muted" style={{ margin: 0 }}>已與帳務收款關聯，同一筆現金僅計一次。</p>
                    ) : linkingReceiptId === rc.id ? (
                      <div className="field">
                        <label htmlFor={`payment-link-${rc.id}`}>帳務收款關聯</label>
                        <select id={`payment-link-${rc.id}`} value={selectedPaymentId}
                          onChange={(e) => setSelectedPaymentId(e.target.value)}>
                          <option value="">建立對應帳務收款</option>
                          {paymentCandidates.map((payment) => (
                            <option key={payment.id} value={payment.id}>
                              關聯既有 {payment.paymentNumber} · NT${payment.amount.toLocaleString()}
                            </option>
                          ))}
                        </select>
                        {selectedPaymentId === '' ? (
                          <select aria-label="此筆收款方式" value={linkMethod}
                            onChange={(e) => setLinkMethod(e.target.value as typeof linkMethod)}>
                            <option value="other">其他方式</option>
                            <option value="cash">現金</option>
                            <option value="transfer">轉帳</option>
                            <option value="check">支票</option>
                          </select>
                        ) : null}
                        <div className="row">
                          <button type="button" className="btn btn-steel"
                            disabled={isLinkingReceiptPayment}
                            onClick={() => void submitPaymentLink(rc)}>
                            {isLinkingReceiptPayment ? '關聯中…' : '確認帳務關聯'}
                          </button>
                          <button type="button" className="btn btn-ghost"
                            onClick={() => setLinkingReceiptId(null)}>取消</button>
                        </div>
                      </div>
                    ) : (
                      <button type="button" className="btn btn-ghost"
                        disabled={loadingPaymentCandidates || !receiptPaymentReady}
                        onClick={() => void openPaymentLink(rc)}>
                        {!receiptPaymentReady ? '核對帳務關聯中…' : loadingPaymentCandidates ? '載入帳務收款中…' : '連結報價帳務'}
                      </button>
                    )}
                  </div>
                ) : null}
                {isBoss && exp && exp.status !== 'cancelled' ? (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={reviewBusy}
                    onClick={() => {
                      if (reviewBusy) return
                      if (
                        !window.confirm(
                          `確定取消（作廢）支出「${exp.item}」NT$${exp.amount.toLocaleString()}？\n作廢後不計入合計，並通知申請人。`,
                        )
                      ) {
                        return
                      }
                      void review.run(async()=>{await cancelExpense({id:exp.id,note:'老闆取消（作廢）'});return '支出已作廢'})
                    }}
                  >
                    取消作廢
                  </button>
                ) : null}
                {isBoss && exp ? <FieldFinanceDeleteButton kind="expense" recordId={exp.id} disabled={reviewBusy} /> : null}
                {isBoss && rc && rc.status !== 'cancelled' ? (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={reviewBusy || !receiptPaymentReady || isVoidingLinkedReceiptPayment}
                    onClick={() => {
                      if (reviewBusy || !receiptPaymentReady) return
                      if (linkByReceipt.has(rc.id)) {
                        const reason = window.prompt('請填寫現場與帳務收款共同作廢的原因')
                        if (!reason?.trim()) return
                        if (!window.confirm(`確定同時作廢現場收款與報價帳務收款 NT${rc.amount.toLocaleString()}？`)) return
                        void voidLinkedReceiptPayment({ receiptId: rc.id, reason }).catch((error) => window.alert((error as Error).message))
                        return
                      }
                      if (!window.confirm(`確定取消（作廢）收款 NT${rc.amount.toLocaleString()}？\\n作廢後不計入合計，並通知申請人。`)) return
                      void review.run(async()=>{await cancelReceipt({id:rc.id,note:'老闆取消（作廢）'});return '收款已作廢'})
                    }}
                  >
                    {linkByReceipt.has(rc.id) ? '現場與帳務共同作廢' : '取消作廢'}
                  </button>
                ) : null}
                {isBoss && rc ? <FieldFinanceDeleteButton kind="receipt" recordId={rc.id} disabled={reviewBusy || !receiptPaymentReady || isVoidingLinkedReceiptPayment || isLinkingReceiptPayment} /> : null}
              </div>
            )
          })
        )}
      </section>

      <section className="panel stack">
        <strong>支出分類統計</strong>
        <p className="muted" style={{ margin: 0 }}>
          {siteScope ? '只計此工地已確認支出，依目前月份彙總。' : '只計已確認支出，依目前月份與工地篩選彙總。'}
        </p>
        {categorySummary.length === 0 ? (
          <div className="empty">目前篩選沒有已確認支出</div>
        ) : (
          <div className="grid-2">
            {categorySummary.map((row) => (
              <div className="site-link" key={row.name}>
                <p style={{ margin: 0 }}>
                  {row.icon ? `${row.icon} ` : ''}{row.name}
                </p>
                <h3>NT${row.total.toLocaleString()}</h3>
              </div>
            ))}
          </div>
        )}
      </section>

        </div>
      </details>}
      </div>
      {viewingSignatureUrl ? (
        <div className="signature-viewer-backdrop" role="presentation">
          <section
            className="signature-viewer-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="查看簽收"
          >
            <div className="row between">
              <div>
                <strong>簽收</strong>
                <p className="muted" style={{ margin: '4px 0 0' }}>
                  收款人：{viewingSignatureName}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setViewingSignatureUrl(null)
                  setViewingSignatureName('')
                }}
              >
                關閉
              </button>
            </div>
            <div className="signature-viewer-image-wrap">
              <img src={viewingSignatureUrl} alt="手寫簽收" />
            </div>
          </section>
        </div>
      ) : null}

      <ReceiptSignatureSheet
        open={signatureOpen}
        initialPreviewUrl={signaturePreviewUrl}
        onCancel={() => setSignatureOpen(false)}
        onConfirm={(file, previewUrl) => {
          if (signaturePreviewUrl) URL.revokeObjectURL(signaturePreviewUrl)
          setProofFiles([file])
          setSignaturePreviewUrl(previewUrl)
          setSignatureOpen(false)
        }}
      />
    </div>
  )
}
