import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { QuoteFinanceDeleteButton } from '@/components/QuoteFinanceDeleteButton'
import { hasFeature } from '@/domain/featureAccess'
import { hasPermission, PERMISSIONS } from '@/domain/permissions'
import { permissionRoleOf } from '@/domain/roleGroups'
import {
  CUSTOMER_ACCEPT_LABELS,
  calcQuoteTotals,
  isQuoteEditable,
} from '@/domain/quoteWorkflow'
import { QUOTE_ITEM_KIND_LABELS } from '@/domain/rules'
import type {
  QuoteExportSnapshot,
  QuotationItemKind,
  TaxMode,
} from '@/domain/types'
import { useQuoteDetail } from '@/hooks/useQuotes'
import { useFieldFinance } from '@/hooks/useFieldFinance'
import { useUser } from '@/hooks/useUser'
import {
  buildQuoteCsv,
  buildQuotePrintHtml,
  downloadBlob,
  downloadTextFile,
  generateQuotePdfBlob,
  printHtmlDocument,
  quotePdfFilename,
} from '@/lib/quoteExport'
import { formatTaipei } from '@/lib/time'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { isFormalMode } from '@/lib/dataMode'
import { BillingPanel } from '@/pages/BillingPanel'
import { ChangeOrdersPanel } from '@/pages/ChangeOrdersPanel'
import { FinanceSummaryPanel } from '@/pages/FinanceSummaryPanel'
import { PaymentsPanel } from '@/pages/PaymentsPanel'
import { RefundsPanel } from '@/pages/RefundsPanel'
import { WorkIcon, type WorkIconName } from '@/components/WorkIcon'
import { RefinedTitle } from '@/components/RefinedPage'

type QuoteTab = 'edit' | 'versions' | 'billing' | 'finance'

export function QuoteDetailPage() {
  const { quoteId = '' } = useParams()
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const [tab, setTab] = useState<QuoteTab>(() => search.get('export') === '1' ? 'versions' : search.get('tab') === 'billing' ? 'billing' : 'edit')
  const previewDialog = useRef<HTMLDialogElement>(null)
  const metaDetails = useRef<HTMLDetailsElement>(null)
  useEffect(() => { setTab(search.get('export') === '1' ? 'versions' : search.get('tab') === 'billing' ? 'billing' : 'edit') }, [search, quoteId])
  useEffect(() => { window.scrollTo({ top: 0 }) }, [tab, quoteId])
  const { user } = useUser()
  const canAccess = hasFeature(user, 'quotes')
  const { receipts: fieldReceipts, receiptPaymentLinks, receiptPaymentReady } = useFieldFinance(user?.id)
  const {
    quote,
    items,
    versions,
    changeOrders,
    isLoading,
    error, refreshing, versionsLoading, versionsError, versionsRefreshing, billingLoading, billingError, billingRefreshing, financeLoading, financeError, financeRefreshing,
    updateMeta,
    addItem,
    updateItem,
    removeItem,
    reorderItems,
    exportVersion,
    setStatus,
    createChangeOrder,
    addChangeOrderItem,
    removeChangeOrderItem,
    setChangeOrderStatus,
    listChangeOrderItems,
    billingMilestones,
    billingDocuments,
    createBillingMilestone,
    createBillingDocument,
    issueBillingDocument,
    manageBillingRecord,
    payments,
    paymentAllocations,
    advances,
    advanceApplications,
    createCustomerPayment,
    allocatePayment,
    createCustomerAdvance,
    applyCustomerAdvance,
    creditNotes,
    refunds,
    createCustomerCreditNote,
    createCustomerRefund,
    operatingCosts,
    createCaseOperatingCost,
    saving,
  } = useQuoteDetail(canAccess ? quoteId : undefined)

  const effectiveRole = user ? permissionRoleOf(user) : 'member'
  const canEdit =
    Boolean(user) &&
    hasPermission(effectiveRole, PERMISSIONS.QUOTE_CREATE) &&
    isQuoteEditable(quote?.workflowStatus)
  const canExport =
    Boolean(user) &&
    (hasPermission(effectiveRole, PERMISSIONS.QUOTE_EXPORT) ||
      hasPermission(effectiveRole, PERMISSIONS.QUOTE_PUBLISH))
  const canMark =
    Boolean(user) && hasPermission(effectiveRole, PERMISSIONS.QUOTE_MARK_ACCEPT)
  const canDelete =
    Boolean(user) && hasPermission(effectiveRole, PERMISSIONS.QUOTE_DELETE)

  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const actionLock = useRef(false)
  const [localBusy, setLocalBusy] = useState(false)
  const [title, setTitle] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [siteAddress, setSiteAddress] = useState('')
  const [taxMode, setTaxMode] = useState<TaxMode>('exclusive')
  const [discount, setDiscount] = useState('0')
  const [notes, setNotes] = useState('')
  const [paymentTerms, setPaymentTerms] = useState('依約定')
  const [validUntil, setValidUntil] = useState('')

  const [kind, setKind] = useState<QuotationItemKind>('material')
  const [description, setDescription] = useState('')
  const [qty, setQty] = useState('1')
  const [unit, setUnit] = useState('式')
  const [unitPrice, setUnitPrice] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editKind, setEditKind] = useState<QuotationItemKind>('material')
  const [editDescription, setEditDescription] = useState('')
  const [editQty, setEditQty] = useState('1')
  const [editUnit, setEditUnit] = useState('式')
  const [editUnitPrice, setEditUnitPrice] = useState('')

  useEffect(() => {
    if (!quote) return
    setTitle(quote.title)
    setCustomerName(quote.customerName)
    setSiteAddress(quote.siteAddress)
    setTaxMode(quote.taxMode)
    setDiscount(String(quote.discount ?? 0))
    setNotes(quote.notes || '')
    setPaymentTerms(quote.paymentTerms || '依約定')
    setValidUntil(quote.validUntil || '')
  }, [quote?.id, quote?.title, quote?.customerName, quote?.siteAddress, quote?.taxMode, quote?.discount, quote?.notes, quote?.paymentTerms, quote?.validUntil])

  const totals = useMemo(
    () =>
      calcQuoteTotals({
        items,
        discount: quote?.discount ?? 0,
        taxMode: quote?.taxMode ?? 'exclusive',
        taxRate: quote?.taxRate,
      }),
    [items, quote?.discount, quote?.taxMode, quote?.taxRate],
  )


  async function pdfOptions() {
    if (!quote || !user || !canExport || quote.organizationId !== user.organizationId) {
      throw new Error('無權匯出此報價')
    }
    const companyName = isFormalMode()
      ? await supabaseRepos.getQuoteOrganizationName(quote.organizationId)
      : '工程管家（示範）'
    return {
      companyName,
      contactPhone: quote?.customerPhone ?? null,
      constructionNotes: quote?.constructionNotes ?? null,
    }
  }

  function assertQuoteReadyForExport() {
    if (!canExport || !canAccess) throw new Error('沒有匯出權限')
    if (!quote) throw new Error('案件資料尚未載入，請稍後再試')
    if (error || isLoading || refreshing || versionsLoading || versionsRefreshing || versionsError) throw new Error('報價或版本資料尚未確認，請重新整理後再試')
    if (typeof quote.amountAfterTax !== 'number') {
      throw new Error('總金額尚未就緒，請重新整理後再試')
    }
  }

  async function renderPdfDownload(snapshot: QuoteExportSnapshot) {
    const blob = await generateQuotePdfBlob(snapshot, await pdfOptions())
    downloadBlob(quotePdfFilename(snapshot), blob)
  }

  async function renderPrint(snapshot: QuoteExportSnapshot) {
    const html = buildQuotePrintHtml(snapshot, await pdfOptions())
    await printHtmlDocument(html)
  }

  async function saveMeta(e: FormEvent) {
    e.preventDefault()
    if (!canEdit || busy || actionLock.current) return
    actionLock.current = true; setLocalBusy(true)
    setActionError(null)
    setActionSuccess(null)
    try {
      await updateMeta({
        title,
        customerName,
        siteAddress,
        taxMode,
        discount: Number(discount) || 0,
        notes,
        paymentTerms,
        validUntil: validUntil || null,
      })
      setActionSuccess('案件資料已儲存')
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '儲存失敗')
    } finally { actionLock.current = false; setLocalBusy(false) }
  }

  async function submitItem(e: FormEvent) {
    e.preventDefault()
    if (!canEdit || busy || actionLock.current) return
    actionLock.current = true; setLocalBusy(true)
    setActionError(null)
    setActionSuccess(null)
    try {
      await addItem({ kind, description, qty: Number(qty) || 0, unit, unitPrice: Number(unitPrice) || 0 })
      setDescription('')
      setUnitPrice('')
      setQty('1')
      setActionSuccess('細項已加入')
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '細項儲存失敗')
    } finally { actionLock.current = false; setLocalBusy(false) }
  }

  function startInlineEdit(item: (typeof items)[number]) {
    setEditingId(item.id)
    setEditKind(item.kind)
    setEditDescription(item.description)
    setEditQty(String(item.qty))
    setEditUnit(item.unit)
    setEditUnitPrice(String(item.unitPrice))
  }

  function cancelInlineEdit() {
    setEditingId(null)
    setEditDescription('')
    setEditUnitPrice('')
  }

  async function saveInlineItem(e: FormEvent) {
    e.preventDefault()
    if (!editingId || !canEdit || busy || actionLock.current) return
    actionLock.current = true; setLocalBusy(true)
    setActionError(null)
    setActionSuccess(null)
    try {
      await updateItem({
        itemId: editingId,
        patch: { kind: editKind, description: editDescription, qty: Number(editQty) || 0, unit: editUnit, unitPrice: Number(editUnitPrice) || 0 },
      })
      cancelInlineEdit()
      setActionSuccess('細項已更新')
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '細項更新失敗')
    } finally { actionLock.current = false; setLocalBusy(false) }
  }

  async function doExport(format: 'pdf' | 'csv' | 'print') {
    if (!canExport || busy || actionLock.current) return
    actionLock.current = true
    setActionError(null)
    setActionSuccess(null)
    setExporting(true)
    try {
      assertQuoteReadyForExport()
      const { version } = await exportVersion(format)
      const snap = version.snapshot
      if (format === 'csv') {
        downloadTextFile(
          quotePdfFilename(snap).replace(/\.pdf$/i, '.csv'),
          buildQuoteCsv(snap),
          'text/csv;charset=utf-8',
        )
        setActionSuccess('CSV 已下載')
      } else if (format === 'pdf') {
        await renderPdfDownload(snap)
        setActionSuccess('PDF 已產生並開始下載')
      } else {
        await renderPrint(snap)
        setActionSuccess('已開啟列印預覽')
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '匯出失敗')
    } finally {
      actionLock.current = false
      setExporting(false)
    }
  }

  async function downloadLatestPdf() {
    if (!canExport || busy || actionLock.current) return
    actionLock.current = true
    setActionError(null)
    setActionSuccess(null)
    setExporting(true)
    try {
      assertQuoteReadyForExport()
      const latest = versions[0]
      if (latest) {
        await renderPdfDownload(latest.snapshot)
        setActionSuccess('最新版本 PDF 已下載')
        return
      }
      const { version } = await exportVersion('pdf')
      await renderPdfDownload(version.snapshot)
      setActionSuccess('PDF 已產生並開始下載')
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '下載失敗')
    } finally {
      actionLock.current = false
      setExporting(false)
    }
  }

  async function viewVersion(
    snapshot: QuoteExportSnapshot,
    mode: 'pdf' | 'print',
  ) {
    if (!canExport || busy || actionLock.current) return
    actionLock.current = true
    setActionError(null)
    setActionSuccess(null)
    setExporting(true)
    try {
      if (mode === 'pdf') {
        await renderPdfDownload(snapshot)
        setActionSuccess('版本 PDF 已下載')
      } else {
        await renderPrint(snapshot)
        setActionSuccess('已開啟列印預覽')
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '開啟失敗')
    } finally {
      actionLock.current = false
      setExporting(false)
    }
  }

  const busy = saving || exporting || localBusy || refreshing
  const billingBusy = busy || billingRefreshing
  const financeBusy = billingBusy || financeRefreshing
  const versionBusy = busy || versionsRefreshing

  async function runQuoteAction(action: () => Promise<unknown>, message: string) {
    if (busy || actionLock.current) return
    actionLock.current = true
    setLocalBusy(true); setActionError(null); setActionSuccess(null)
    try { await action(); setActionSuccess(message) }
    catch (err) { setActionError(err instanceof Error ? err.message : '報價操作失敗') }
    finally { actionLock.current = false; setLocalBusy(false) }
  }

  if (!canAccess) return <section className="panel stack"><strong>報價與請款</strong><p role="alert">目前沒有報價功能權限。</p><Link to="/more">返回更多</Link></section>

  if (isLoading) {
    return (
      <div className="panel">
        <p className="muted">載入報價案件…</p>
      </div>
    )
  }
  if (error || !quote || quote.organizationId !== user?.organizationId) {
    return (
      <div className="panel stack">
        <p role="alert">{(error as Error)?.message || '找不到報價案件或無權存取'}</p>
        <Link to="/quotes">返回列表</Link>
      </div>
    )
  }

  const tabs: { id: QuoteTab; label: string; icon: WorkIconName }[] = [
    { id: 'edit', label: '報價', icon: 'document' },
    { id: 'versions', label: '版本／匯出', icon: 'checklist' },
    { id: 'billing', label: '請款', icon: 'wallet' },
    { id: 'finance', label: '帳務', icon: 'income' },
  ]

  return (
    <div className={`stack fade-up quote-detail-page${tab === 'edit' ? ' has-quote-total' : ''}`}>
      <RefinedTitle title={tab==='edit'?'編輯報價':tab==='versions'?'報價版本與匯出':tab==='billing'?'請款管理':'案件帳務'} back="/quotes"><span className={`badge ${quote.workflowStatus==='accepted'?'ok':'steel'}`}>{CUSTOMER_ACCEPT_LABELS[quote.workflowStatus]}</span></RefinedTitle>
      <section className="panel refined-quote-identity">
        <div className="row"><WorkIcon name="site" /><h2>{quote.title}</h2>{canEdit && <button type="button" className="refined-edit-meta" aria-label="編輯案件資料" onClick={()=>{setTab('versions');if(metaDetails.current)metaDetails.current.open=true}}><WorkIcon name="edit" /></button>}</div>
        <div className="refined-quote-meta"><span><WorkIcon name="person" />{quote.customerName || '未填寫客戶'}</span><span><WorkIcon name="pin" />{quote.siteAddress || '未填寫地址'}</span><small>{quote.quoteNumber}{quote.currentVersion>0?` · v${quote.currentVersion}`:''}</small></div>
      </section>
      <nav className="workspace-site-tabs" aria-label="報價功能">
        {tabs.map(item => <button key={item.id} type="button" aria-pressed={tab === item.id} className={tab === item.id ? 'is-active' : ''} aria-controls={`quote-tab-${item.id}`} onClick={() => setTab(item.id)}><WorkIcon name={item.icon} /><span>{item.label}</span></button>)}
      </nav>
      {actionSuccess ? (
        <p role="status" className="workspace-quote-feedback" style={{ color: 'var(--status-ok-ink)' }}>{actionSuccess}</p>
      ) : null}
      {actionError ? (
        <p role="alert" className="workspace-quote-feedback" style={{ color: 'var(--danger)' }}>{actionError}</p>
      ) : null}
      <div className="stack workspace-site-tab-content" id="quote-tab-edit" hidden={tab !== 'edit'}>
      <section className="panel stack quote-editor">
        <div className="row between" style={{ gap: 12 }}>
          <div>
            <strong className="refined-heading"><WorkIcon name="plus" /> 快速加入細項</strong>

          </div>

        </div>
        {canEdit ? (
          <form className="stack quote-quick-form" onSubmit={(e) => void submitItem(e)}>
            <div className="field">
              <label htmlFor="quote-item-description">項目名稱</label>
              <input id="quote-item-description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="例如：廚房插座新增" required />
            </div>
            <div className="quote-entry-grid">
              <div className="field"><label htmlFor="quote-item-kind">類型</label><select id="quote-item-kind" value={kind} onChange={(e) => setKind(e.target.value as QuotationItemKind)}><option value="material">材料</option><option value="labor">工資</option><option value="other">其他</option></select></div>
              <div className="field"><label htmlFor="quote-item-unit">單位</label><input id="quote-item-unit" value={unit} onChange={(e) => setUnit(e.target.value)} required /></div>
              <div className="field"><label htmlFor="quote-item-qty">數量</label><input id="quote-item-qty" type="number" min="0" step="0.001" value={qty} onChange={(e) => setQty(e.target.value)} required /></div>
              <div className="field"><label htmlFor="quote-item-price">單價</label><input id="quote-item-price" type="number" min="0" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} required /></div>
            </div>
            <div className="row between" style={{ gap: 12 }}>
              <span className="quote-line-preview">本項 NT${((Number(qty) || 0) * (Number(unitPrice) || 0)).toLocaleString()}</span>
              <button className="btn btn-primary refined-add-item" type="submit" disabled={busy}><WorkIcon name="plus" /> 加入細項</button>
            </div>
          </form>
        ) : <p className="muted">此報價目前不可再新增或修改細項</p>}
      </section>

      <section className="panel stack quote-items-panel">
        <div className="row between"><strong>報價明細（{items.length} 項）</strong>{canEdit ? <span className="muted">點選修改</span> : null}</div>
        {items.length === 0 ? <div className="empty">尚無細項，從上方開始加入。</div> : (
          <div className="quote-items-list">
            {items.map((item, index) => {
              const isEditing = editingId === item.id
              return (
                <article key={item.id} className={`quote-item-row${isEditing ? ' is-editing' : ''}`}>
                  <button type="button" className="quote-item-summary" onClick={() => { if (canEdit) { if (isEditing) cancelInlineEdit(); else startInlineEdit(item) } }} aria-expanded={isEditing} disabled={!canEdit || busy}>
                    <span className="quote-item-number">#{item.lineNo}</span>
                    <span className="quote-item-copy"><strong>{item.description}</strong><small>{QUOTE_ITEM_KIND_LABELS[item.kind]} · {item.qty} {item.unit} × NT${item.unitPrice.toLocaleString()}</small></span>
                    <strong className="quote-item-amount">NT${item.amount.toLocaleString()}</strong>
                    {canEdit ? <span className="quote-item-chevron" aria-hidden="true"><WorkIcon name="edit" /></span> : null}
                  </button>
                  {isEditing && canEdit ? (
                    <form className="quote-inline-form" onSubmit={(e) => void saveInlineItem(e)}>
                      <div className="field"><label htmlFor={`quote-edit-description-${item.id}`}>項目名稱</label><input id={`quote-edit-description-${item.id}`} value={editDescription} onChange={(e) => setEditDescription(e.target.value)} required /></div>
                      <div className="quote-entry-grid">
                        <div className="field"><label htmlFor={`quote-edit-kind-${item.id}`}>類型</label><select id={`quote-edit-kind-${item.id}`} value={editKind} onChange={(e) => setEditKind(e.target.value as QuotationItemKind)}><option value="material">材料</option><option value="labor">工資</option><option value="other">其他</option></select></div>
                        <div className="field"><label htmlFor={`quote-edit-unit-${item.id}`}>單位</label><input id={`quote-edit-unit-${item.id}`} value={editUnit} onChange={(e) => setEditUnit(e.target.value)} required /></div>
                        <div className="field"><label htmlFor={`quote-edit-qty-${item.id}`}>數量</label><input id={`quote-edit-qty-${item.id}`} type="number" min="0" step="0.001" value={editQty} onChange={(e) => setEditQty(e.target.value)} required /></div>
                        <div className="field"><label htmlFor={`quote-edit-price-${item.id}`}>單價</label><input id={`quote-edit-price-${item.id}`} type="number" min="0" value={editUnitPrice} onChange={(e) => setEditUnitPrice(e.target.value)} required /></div>
                      </div>
                      <div className="quote-inline-actions">
                        <button className="btn btn-steel" type="submit" disabled={busy}>儲存修改</button>
                        <button className="btn btn-ghost" type="button" disabled={busy} onClick={cancelInlineEdit}>取消</button>
                        <button type="button" className="btn btn-ghost" aria-label="向上移動細項" disabled={busy || index === 0} onClick={() => { const ids = items.map((i) => i.id); [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]]; void runQuoteAction(()=>reorderItems(ids),'細項順序已更新') }}>↑</button>
                        <button type="button" className="btn btn-ghost" aria-label="向下移動細項" disabled={busy || index === items.length - 1} onClick={() => { const ids = items.map((i) => i.id); [ids[index + 1], ids[index]] = [ids[index], ids[index + 1]]; void runQuoteAction(()=>reorderItems(ids),'細項順序已更新') }}>↓</button>
                        <button type="button" className="btn btn-danger" disabled={busy} onClick={() => { if(window.confirm(`確認刪除「${item.description}」？`)) void runQuoteAction(async()=>{await removeItem(item.id);cancelInlineEdit()},'細項已刪除') }}>刪除</button>
                      </div>
                    </form>
                  ) : null}
                </article>
              )
            })}
          </div>
        )}
      </section>
      <section className="panel stack">
        <strong>金額摘要</strong>
        <p style={{ margin: 0 }}>
          小計 NT${totals.subtotal.toLocaleString()}
          <br />
          折扣 NT${totals.discount.toLocaleString()}
          <br />
          稅額 NT${totals.taxAmount.toLocaleString()}
          <br />
          <strong>總金額 NT${totals.total.toLocaleString()}</strong>
        </p>
        {quote.workflowStatus === 'accepted' ? (
          <p className="muted" style={{ margin: 0 }}>
            已計入有效合約
          </p>
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            尚未計入有效合約
          </p>
        )}
      </section>
      <div className="quote-total-bar" aria-label="報價總額">
        <span><small>報價總額</small><strong>NT${totals.total.toLocaleString()}</strong></span>
        <button type="button" className="btn btn-ghost" onClick={()=>previewDialog.current?.showModal()}><WorkIcon name="document" /> 預覽</button>
        <button type="button" className="btn btn-primary" disabled={!canExport || busy} onClick={()=>setTab('versions')}><WorkIcon name="download" /> 匯出</button>
      </div>
      </div>
      <dialog className="workspace-cover-sheet refined-quote-preview" ref={previewDialog} aria-labelledby="quote-preview-title"><div className="row between"><h2 id="quote-preview-title">報價預覽</h2><button className="workspace-sheet-close" type="button" aria-label="關閉預覽" onClick={()=>previewDialog.current?.close()}><WorkIcon name="close" /></button></div><p className="muted">已儲存的明細與金額，未建立正式匯出版本。</p><strong>{quote.title}</strong>{items.map(item=><div className="refined-preview-item" key={item.id}><span><strong>{item.description}</strong><small>{item.qty} {item.unit} × NT${item.unitPrice.toLocaleString()}</small></span><strong>NT${item.amount.toLocaleString()}</strong></div>)}<div className="row between muted"><span>折扣</span><span>NT${totals.discount.toLocaleString()}</span></div><div className="row between muted"><span>稅額</span><span>NT${totals.taxAmount.toLocaleString()}</span></div><div className="row between"><span>總額</span><strong>NT${totals.total.toLocaleString()}</strong></div><button className="btn btn-primary" type="button" disabled={!canExport || busy} onClick={()=>{previewDialog.current?.close();setTab('versions')}}>前往匯出</button></dialog>
      <div className="stack workspace-site-tab-content" id="quote-tab-versions" hidden={tab !== 'versions'}>
      <details className="panel refined-quote-terms" ref={metaDetails}><summary aria-label="編輯案件及付款條件"><span><WorkIcon name="folder" />折扣<strong>NT${totals.discount.toLocaleString()}</strong><WorkIcon name="chevron" /></span><span><WorkIcon name="wallet" />稅務<strong>NT${totals.taxAmount.toLocaleString()}</strong><WorkIcon name="chevron" /></span><span><WorkIcon name="document" />付款方式<strong>{quote.paymentTerms || '依約定'}</strong><WorkIcon name="chevron" /></span><span><WorkIcon name="calendar" />有效期限<strong>{quote.validUntil || '未設定'}</strong><WorkIcon name="chevron" /></span></summary><div className="refined-disclosure-content stack"><div className="row between"><strong>案件／客戶／工地</strong><small className="muted">更新：{formatTaipei(quote.updatedAt, 'yyyy/MM/dd HH:mm')}</small></div>
        <form className="stack" onSubmit={(e) => void saveMeta(e)}>
          <div className="field">
            <label htmlFor="d-title">案件名稱</label>
            <input
              id="d-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={!canEdit}
              required
            />
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="d-customer">客戶名稱</label>
              <input
                id="d-customer"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                disabled={!canEdit}
              />
            </div>
            <div className="field">
              <label htmlFor="d-addr">工地地址</label>
              <input
                id="d-addr"
                value={siteAddress}
                onChange={(e) => setSiteAddress(e.target.value)}
                disabled={!canEdit}
              />
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="d-tax">稅務</label>
              <select
                id="d-tax"
                value={taxMode}
                onChange={(e) => setTaxMode(e.target.value as TaxMode)}
                disabled={!canEdit}
              >
                <option value="exclusive">未稅＋另計稅</option>
                <option value="inclusive">含稅</option>
                <option value="zero">免稅</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="d-discount">折扣</label>
              <input
                id="d-discount"
                type="number"
                min="0"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
                disabled={!canEdit}
              />
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="d-pay">付款方式</label>
              <input
                id="d-pay"
                value={paymentTerms}
                onChange={(e) => setPaymentTerms(e.target.value)}
                disabled={!canEdit}
              />
            </div>
            <div className="field">
              <label htmlFor="d-valid">有效期限</label>
              <input
                id="d-valid"
                type="date"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
                disabled={!canEdit}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="d-notes">備註</label>
            <textarea
              id="d-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={!canEdit}
              rows={3}
            />
          </div>
          {canEdit ? (
            <button className="btn btn-ghost" type="submit" disabled={busy}>
              儲存案件資料
            </button>
          ) : null}
        </form>
      </div></details>
      {versionsError ? <p role="alert" className="operation-feedback is-error">{versionsError.message}，請重新整理。</p> : versionsLoading ? <p role="status" className="empty">載入版本中…</p> : <section className="panel stack" id="export-panel">
        <strong>匯出</strong>
        {canExport ? (
          <div className="refined-export-grid">
            <button
              type="button"
              className="btn btn-ghost refined-export-main"
              disabled={versionBusy}
              onClick={() => void doExport('pdf')}
            >
              <WorkIcon name="document" /> {exporting ? '匯出中…' : '匯出 PDF'}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={versionBusy}
              onClick={() => void doExport('csv')}
            >
              <WorkIcon name="download" /> 匯出 Excel／CSV
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={versionBusy}
              onClick={() => void doExport('print')}
            >
              列印
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={versionBusy}
              onClick={() => void downloadLatestPdf()}
            >
              下載最新版本 PDF
            </button>
          </div>
        ) : (
          <p className="muted">匯出正式版本需老闆／管理員權限</p>
        )}
        {exporting ? <p className="muted">正在產生報價單，請稍候…</p> : null}
        {canMark ? (
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={versionBusy}
              onClick={()=>{ void runQuoteAction(()=>setStatus('sent_to_customer'),'已標記提供客戶') }}
            >
              標記已提供客戶
            </button>
            <button
              type="button"
              className="btn btn-steel"
              disabled={versionBusy || !['exported','sent_to_customer','rejected'].includes(quote.workflowStatus)}
              onClick={()=>{ if(!window.confirm('確認客戶已接受？接受後明細將凍結並計入有效合約。')) return; void runQuoteAction(()=>setStatus('accepted'),'已標記客戶接受') }}
            >
              客戶已接受
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={versionBusy}
              onClick={()=>{ void runQuoteAction(()=>setStatus('rejected'),'已標記客戶未接受') }}
            >
              客戶未接受
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={versionBusy}
              onClick={()=>{ if(!window.confirm('確認取消此報價案件？')) return; void runQuoteAction(()=>setStatus('cancelled'),'案件已取消') }}
            >
              取消案件
            </button>
          </div>
        ) : null}
        {versions.length > 0 ? (
          <div className="stack">
            <strong>歷史版本</strong>
            {versions.map((v) => {
              return (
                <div key={v.id} className="refined-version-row"><WorkIcon name="document" /><div><strong>v{v.versionNo}{v.versionNo===quote.currentVersion?'（目前版本）':''}</strong><small>{formatTaipei(v.exportedAt, 'MM/dd HH:mm')} · {v.exportFormat} · NT${Number(v.snapshot.total || 0).toLocaleString('zh-TW')}</small></div>
                  <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={!canExport || versionBusy}
                      onClick={() => void viewVersion(v.snapshot, 'pdf')}
                    >
                      下載 PDF
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={!canExport || versionBusy}
                      onClick={() => void viewVersion(v.snapshot, 'print')}
                    >
                      列印
                    </button>
                    {canDelete ? <QuoteFinanceDeleteButton kind="version" recordId={v.id} disabled={busy} /> : null}
                  </div>
                </div>
              )
            })}
          </div>
        ) : null}
      </section>}
        {canDelete ? <section className="panel stack"><QuoteFinanceDeleteButton kind="quote" recordId={quote.id} disabled={busy} onDeleted={()=>navigate('/quotes',{replace:true})} /></section> : null}
      </div>
      <div className="stack workspace-site-tab-content" id="quote-tab-billing" hidden={tab !== 'billing'}>
      {billingError ? <p role="alert" className="operation-feedback is-error">{billingError.message}，請重新整理。</p> : billingLoading ? <p role="status" className="empty">載入請款資料中…</p> : <>
      <BillingPanel
        quote={quote}
        changeOrders={changeOrders}
        milestones={billingMilestones}
        documents={billingDocuments}
        userRole={effectiveRole}
        saving={billingBusy}
        createBillingMilestone={createBillingMilestone}
        createBillingDocument={createBillingDocument}
        issueBillingDocument={issueBillingDocument}
        manageBillingRecord={manageBillingRecord}
        onError={message=>{setActionSuccess(null);setActionError(message)}}
        onSuccess={message=>{setActionError(null);setActionSuccess(message)}}
      />
      <ChangeOrdersPanel
        quote={quote}
        changeOrders={changeOrders}
        userRole={effectiveRole}
        saving={billingBusy}
        createChangeOrder={createChangeOrder}
        addChangeOrderItem={addChangeOrderItem}
        removeChangeOrderItem={removeChangeOrderItem}
        setChangeOrderStatus={setChangeOrderStatus}
        listChangeOrderItems={listChangeOrderItems}
        onError={message=>{setActionSuccess(null);setActionError(message)}}
        onSuccess={message=>{setActionError(null);setActionSuccess(message)}}
      />
      </>}
      </div>
      <div className="stack workspace-site-tab-content" id="quote-tab-finance" hidden={tab !== 'finance'}>
      {billingError || financeError ? <p role="alert" className="operation-feedback is-error">{(billingError || financeError)?.message}，請重新整理。</p> : billingLoading || financeLoading ? <p role="status" className="empty">載入帳務資料中…</p> : <>
      <PaymentsPanel
        quote={quote}
        billingDocuments={billingDocuments}
        payments={payments}
        receiptPaymentReady={receiptPaymentReady}
        linkedFieldReceipts={fieldReceipts.filter((receipt) => receipt.quotationId === quote.id && receipt.status === 'confirmed' && receiptPaymentLinks.some((link) => link.receiptId === receipt.id)).length}
        unlinkedFieldReceipts={fieldReceipts.filter((receipt) => receipt.quotationId === quote.id && receipt.status === 'confirmed' && !receiptPaymentLinks.some((link) => link.receiptId === receipt.id)).length}
        allocations={paymentAllocations}
        advances={advances}
        advanceApplications={advanceApplications}
        userRole={effectiveRole}
        saving={financeBusy}
        createCustomerPayment={createCustomerPayment}
        allocatePayment={allocatePayment}
        createCustomerAdvance={createCustomerAdvance}
        applyCustomerAdvance={applyCustomerAdvance}
        onError={message=>{setActionSuccess(null);setActionError(message)}}
        onSuccess={message=>{setActionError(null);setActionSuccess(message)}}
      />

      <RefundsPanel
        quote={quote}
        changeOrders={changeOrders}
        billingDocuments={billingDocuments}
        payments={payments}
        creditNotes={creditNotes}
        refunds={refunds}
        userRole={effectiveRole}
        saving={financeBusy}
        createCustomerCreditNote={createCustomerCreditNote}
        createCustomerRefund={createCustomerRefund}
        onError={message=>{setActionSuccess(null);setActionError(message)}}
        onSuccess={message=>{setActionError(null);setActionSuccess(message)}}
      />

      <FinanceSummaryPanel
        quote={quote}
        changeOrders={changeOrders}
        billingDocuments={billingDocuments}
        payments={payments}
        creditNotes={creditNotes}
        refunds={refunds}
        operatingCosts={operatingCosts}
        userRole={effectiveRole}
        financeAuthorized={Boolean(user?.financeAuthorized)}
        saving={financeBusy}
        createCaseOperatingCost={createCaseOperatingCost}
        onError={message=>{setActionSuccess(null);setActionError(message)}}
        onSuccess={message=>{setActionError(null);setActionSuccess(message)}}
      />
      </>}
      </div>
    </div>
  )
}
