import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ensureLiffReady } from '@/lib/liffApp'
import { LiffFrame } from '@/components/LiffFrame'
import { WorkIcon } from '@/components/WorkIcon'
import { AccountingLocationPicker } from '@/components/AccountingLocationPicker'
import { ReceiptSignatureSheet } from '@/components/ReceiptSignatureSheet'
import { pickAutoQuoteId } from '@/domain/fieldFinance'
import { selectAccountingSites } from '@/domain/siteStatus'
import { useExpenseCategories } from '@/hooks/useExpenseCategories'
import { useTemporaryLocations } from '@/hooks/useTemporaryLocations'
import { useFieldFinance } from '@/hooks/useFieldFinance'
import { useQuotes } from '@/hooks/useQuotes'
import { useSites } from '@/hooks/useSites'
import { useUser } from '@/hooks/useUser'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { taipeiDateString } from '@/lib/time'

type Kind = 'expense' | 'receipt'

export function LiffExpensePage() {
  const { user } = useUser()
  const { sites } = useSites()
  const openSites = useMemo(() => selectAccountingSites(sites), [sites])
  const { quotes } = useQuotes(user?.id)
  const { categories, isLoading: categoriesLoading, error: categoriesError } =
    useExpenseCategories(user)
  const {
    temporaryLocations,
    upsertTemporaryLocation,
    isUpsertingTemporaryLocation,
    upsertTemporaryLocationError,
  } = useTemporaryLocations(user)
  const {
    createExpense,
    isCreatingExpense,
    createExpenseError,
    createAdvance,
    isCreatingAdvance,
    createAdvanceError,
    createReceipt,
    isCreatingReceipt,
    createReceiptError,
  } = useFieldFinance(user?.id)

  const submitLock = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const [kind, setKind] = useState<Kind>('expense')
  const [locationChoice, setLocationChoice] = useState('')
  const [newLocationName, setNewLocationName] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [spentOn, setSpentOn] = useState(taipeiDateString())
  const [receivedOn, setReceivedOn] = useState(taipeiDateString())
  const [quotationId, setQuotationId] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [receiptSignatureFile, setReceiptSignatureFile] = useState<File | null>(null)
  const [signatureOpen, setSignatureOpen] = useState(false)
  const [signaturePreviewUrl, setSignaturePreviewUrl] = useState<string | null>(null)
  const [isAdvanceExpense, setIsAdvanceExpense] = useState(false)
  const [doneMsg, setDoneMsg] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    void ensureLiffReady('expense').then(() => {
      if (!active) return
      const params = new URLSearchParams(window.location.search)
      const requestedKind = params.get('kind')
      if (requestedKind === 'expense' || requestedKind === 'receipt') setKind(requestedKind)
      if (requestedKind === 'expense' && params.get('advance') === '1') setIsAdvanceExpense(true)
      const suggestedAmount = params.get('amount') ?? ''
      if (/^[1-9][0-9]{0,8}$/.test(suggestedAmount)) setAmount(current => current || suggestedAmount)
      const item = params.get('item')?.trim() ?? ''
      if (item.length >= 2 && item.length <= 200) setNote(current => current || item)
    })
    return () => { active = false }
  }, [])

  const [submitError, setSubmitError] = useState<string | null>(null)

  const busy = submitting || isCreatingExpense || isCreatingAdvance || isCreatingReceipt
  const err =
    kind === 'expense'
      ? isAdvanceExpense
        ? createAdvanceError
        : createExpenseError
      : createReceiptError
  const selectedCategory = categories.find((x) => x.id === categoryId) ?? null
  const selectedSiteId = locationChoice.startsWith('site:')
    ? locationChoice.slice(5)
    : ''

  async function resolveLocationTarget() {
    if (locationChoice.startsWith('site:')) {
      return {
        siteId: locationChoice.slice(5),
        temporaryLocationId: null as string | null,
        locationText: null as string | null,
      }
    }
    if (locationChoice.startsWith('temp:')) {
      const id = locationChoice.slice(5)
      const location = temporaryLocations.find((x) => x.id === id)
      return {
        siteId: null as string | null,
        temporaryLocationId: id,
        locationText: location?.name ?? null,
      }
    }
    if (locationChoice === 'new') {
      const location = await upsertTemporaryLocation(newLocationName)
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

  const siteQuotes = useMemo(() => {
    if (!selectedSiteId) return []
    return (quotes ?? []).filter(
      (q) =>
        q.projectId === selectedSiteId &&
        q.workflowStatus === 'accepted' &&
        !q.deletedAt,
    )
  }, [quotes, selectedSiteId])

  useEffect(() => {
    if (!selectedSiteId || kind !== 'receipt') {
      setQuotationId('')
      return
    }
    setQuotationId(pickAutoQuoteId(quotes ?? [], selectedSiteId) || '')
  }, [selectedSiteId, kind, quotes])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitLock.current || busy || isUpsertingTemporaryLocation) return
    setDoneMsg(null)
    const n = Number(amount)
    if (!Number.isFinite(n) || n <= 0 || (kind==='expense' && (!selectedCategory || (isAdvanceExpense && files.length > 1)))) return

    submitLock.current = true
    setSubmitting(true)
    setSubmitError(null)
    try {
    await runOnlineOperation(async (assertConnected) => {
    const target = await resolveLocationTarget()
    assertConnected()
    if (kind === 'expense') {
      if (!selectedCategory) return
      if (isAdvanceExpense) {
        await createAdvance({
          assertConnected,
          siteId: target.siteId,
          temporaryLocationId: target.temporaryLocationId,
          misc: !target.siteId,
          locationText: target.locationText,
          item: selectedCategory.name,
          amount: n,
          note: note.trim() || null,
          receiptFiles: files,
        })
        setDoneMsg(`已登記代墊 NT${n.toLocaleString()}`)
      } else {
        await createExpense({
          assertConnected,
          siteId: target.siteId,
          temporaryLocationId: target.temporaryLocationId,
          misc: false,
          locationText: target.locationText,
          item: selectedCategory.name,
          expenseCategoryId: selectedCategory.id,
          spentOn,
          amount: n,
          note: note.trim() || null,
          receiptFiles: files,
        })
        setDoneMsg(`已送出支出 NT${n.toLocaleString()}`)
      }
    } else {
      await createReceipt({
          assertConnected,
        siteId: target.siteId,
        temporaryLocationId: target.temporaryLocationId,
        misc: !target.siteId,
        locationText: target.locationText,
        amount: n,
        sourceNote: note.trim() || null,
        receivedOn,
        quotationId: target.siteId ? quotationId || null : null,
        proofFiles: receiptSignatureFile ? [receiptSignatureFile] : [],
      })
      setDoneMsg(`已送出收款 NT$${n.toLocaleString()}（待確認）`)
    }

    if (kind === 'expense') {
      setCategoryId('')
      setIsAdvanceExpense(false)
    }
    setAmount('')
    setNote('')
    setLocationChoice('')
    setNewLocationName('')
    setSpentOn(taipeiDateString())
    setReceivedOn(taipeiDateString())
    setFiles([])
    if (signaturePreviewUrl) URL.revokeObjectURL(signaturePreviewUrl)
    setSignaturePreviewUrl(null)
    setReceiptSignatureFile(null)
    })
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : '送出失敗，請重新連線後再試')
    } finally { submitLock.current=false; setSubmitting(false) }
  }

  return (
    <LiffFrame title={kind === "expense" ? "新增支出" : "新增收款"} liffEntry="expense" feature="expenses" taskStyle titleIcon="document" operationBusy={busy || isUpsertingTemporaryLocation || signatureOpen}>
      {doneMsg ? (
        <section className="panel stack">
          <span className="badge ok">完成</span>
          <strong style={{ margin: 0 }}>{doneMsg}</strong>
          <p className="muted" style={{ margin: 0 }}>
            可關閉回聊天室，或再記一筆。
          </p>
          <button type="button" className="btn btn-ghost" onClick={() => setDoneMsg(null)}>
            再記一筆
          </button>
        </section>
      ) : (
        <form className="stack liff-expense-form liff-task-expense" onSubmit={(e) => void onSubmit(e)}>
          {submitError ? <p role="alert" style={{ color: 'var(--danger)', margin: 0 }}>{submitError}</p> : null}
          <div className="liff-finance-tabs" role="group" aria-label="收支類型">
            <button
              type="button"
              className={`btn ${kind === 'expense' ? 'btn-primary' : 'btn-ghost'}`}
              aria-pressed={kind==='expense'} disabled={busy}
              onClick={() => setKind('expense')}
            >
              <WorkIcon name="expense" /> 支出
            </button>
            <button
              type="button"
              className={`btn ${kind === 'receipt' ? 'btn-primary' : 'btn-ghost'}`}
              aria-pressed={kind==='receipt'} disabled={busy}
              onClick={() => setKind('receipt')}
            >
              <WorkIcon name="income" /> 收款
            </button>
          </div>

          <section className="panel field liff-amount-card">
            <label htmlFor="liff-exp-amt">金額</label>
            <div className="liff-amount-input"><span>NT$</span><input id="liff-exp-amt" type="number" inputMode="numeric" min={1} step={1} value={amount} onChange={e=>setAmount(e.target.value)} placeholder="0" disabled={busy} required /></div>
          </section>

          <section className="panel stack liff-expense-details">
            {kind==='expense' && <div className="field"><label htmlFor="liff-category" className="liff-field-label"><WorkIcon name="checklist" /> 支出分類</label><select id="liff-category" value={categoryId} disabled={busy||categoriesLoading} required onChange={e=>setCategoryId(e.target.value)}><option value="">{categoriesLoading?'載入分類中…':'選擇分類'}</option>{categories.map(category=><option key={category.id} value={category.id}>{category.name}</option>)}</select>{categoriesError && <p role="alert" className="liff-error-note">{(categoriesError as Error).message}</p>}</div>}
            <div className="field">
              <label htmlFor="liff-exp-note" className="liff-field-label"><WorkIcon name="document" />{kind === 'expense' ? '品項／備註（選填）' : '收款備註（選填）'}</label>
              <textarea rows={1} id="liff-exp-note" value={note} disabled={busy} onChange={e=>setNote(e.target.value)} placeholder={kind === 'expense' ? '例如：水管及接頭' : '例如：先收三萬'} />
            </div>
            <AccountingLocationPicker
              sites={openSites} temporaryLocations={temporaryLocations} value={locationChoice}
              onChange={setLocationChoice} newLocationName={newLocationName} onNewLocationNameChange={setNewLocationName}
              disabled={isUpsertingTemporaryLocation || busy} taskStyle
            />

            {kind === 'expense' && <fieldset className="liff-payment-field" disabled={busy}>
              <legend><WorkIcon name="wallet" /> 付款方式</legend>
              <div className="liff-payment-options">
                <label className={!isAdvanceExpense?'is-selected':''}><input type="radio" name="liff-payment" checked={!isAdvanceExpense} onChange={()=>setIsAdvanceExpense(false)} />公司支付</label>
                <label className={isAdvanceExpense?'is-selected':''}><input type="radio" name="liff-payment" checked={isAdvanceExpense} onChange={()=>setIsAdvanceExpense(true)} />個人代墊</label>
              </div>
              {isAdvanceExpense && <small className="muted">送出後等待老闆核銷。</small>}
            </fieldset>}
            <div className="field">
              <label htmlFor="liff-exp-date" className="liff-field-label"><WorkIcon name="calendar" />{kind === 'expense' ? (isAdvanceExpense ? '代墊登記日期' : '支出日期') : '收款日期'}</label>
              <input id="liff-exp-date" type="date" value={kind === 'expense' ? (isAdvanceExpense ? taipeiDateString() : spentOn) : receivedOn} onChange={e=>kind === 'expense' ? setSpentOn(e.target.value) : setReceivedOn(e.target.value)} disabled={busy || (kind === 'expense' && isAdvanceExpense)} required />
            </div>
          {kind === 'receipt' && selectedSiteId ? (
            <div className="field">
              <label htmlFor="liff-exp-quote">關聯報價（選填）</label>
              <select
                id="liff-exp-quote"
                value={quotationId}
                disabled={busy}
                onChange={(e) => setQuotationId(e.target.value)}
              >
                <option value="">不關聯（可後補）</option>
                {siteQuotes.map((q) => (
                  <option key={q.id} value={q.id}>{q.quoteNumber} · {q.title}</option>
                ))}
              </select>
            </div>
          ) : null}

          {kind === 'expense' ? (
            <div className="field">
              <label htmlFor="liff-exp-file" className="liff-field-label"><WorkIcon name="image" /> 收據照片（選填{isAdvanceExpense?'，限一張':'，可多張'}）</label>
              <label className="liff-upload-target" htmlFor="liff-exp-file"><WorkIcon name="camera" /> {files.length ? `已選擇 ${files.length} 張 · 重新選擇` : '拍攝／上傳收據'}</label>
              <input className="liff-file-input" id="liff-exp-file" type="file" accept="image/*" multiple={!isAdvanceExpense} disabled={busy} onChange={e=>setFiles(Array.from(e.target.files ?? []))} />
              {files.length > 0 && <button type="button" className="btn btn-ghost liff-remove-files" disabled={busy} onClick={()=>{setFiles([]);const input=document.getElementById('liff-exp-file') as HTMLInputElement|null;if(input)input.value=''}}>清除已選照片</button>}
              {isAdvanceExpense && files.length > 1 && <p role="alert" className="liff-error-note">代墊目前只支援一張收據，請重新選擇。</p>}
            </div>
          ) : (
            <div className="field">
              <label>簽收</label>
              <button
                type="button"
                className={`signature-trigger${receiptSignatureFile ? ' is-signed' : ''}`}
                disabled={busy}
                onClick={() => setSignatureOpen(true)}
              >
                <span>
                  <strong>{receiptSignatureFile ? '已完成簽收' : '點選開啟簽名'}</strong>
                  <small>
                    {receiptSignatureFile
                      ? '可點擊重新簽名'
                      : '簽名確認後會回到此頁，再送出待確認'}
                  </small>
                </span>
                <span className="signature-trigger-status">
                  {receiptSignatureFile ? '✓' : '✍'}
                </span>
              </button>
              {signaturePreviewUrl ? (
                <div className="signature-preview">
                  <img src={signaturePreviewUrl} alt="簽收預覽" />
                </div>
              ) : null}
            </div>
          )}

          </section>
          {upsertTemporaryLocationError ? (
            <p style={{ color: 'var(--danger)', margin: 0 }}>
              {(upsertTemporaryLocationError as Error).message}
            </p>
          ) : null}
          {err ? (
            <p style={{ color: 'var(--danger)', margin: 0 }}>{(err as Error).message}</p>
          ) : null}

          <div className="liff-submit-bar"><button
            type="submit"
            className="clock-btn in liff-large-action"
            disabled={busy || isUpsertingTemporaryLocation || !Number.isFinite(Number(amount)) || Number(amount) <= 0 || (kind === 'expense' && (!categoryId || categoriesLoading || (isAdvanceExpense && files.length > 1)))}
          >
            <WorkIcon name="check" /> {busy
              ? '送出中…'
              : kind === 'expense'
                ? isAdvanceExpense
                  ? '登記代墊'
                  : '確認送出'
                : '送出待確認'}
          </button></div>
        </form>
      )}

      <ReceiptSignatureSheet
        open={signatureOpen}
        initialPreviewUrl={signaturePreviewUrl}
        onCancel={() => setSignatureOpen(false)}
        onConfirm={(file, previewUrl) => {
          if (signaturePreviewUrl) URL.revokeObjectURL(signaturePreviewUrl)
          setReceiptSignatureFile(file)
          setSignaturePreviewUrl(previewUrl)
          setSignatureOpen(false)
        }}
      />
    </LiffFrame>
  )
}
