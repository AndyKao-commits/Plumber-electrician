import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { LiffFrame } from '@/components/LiffFrame'
import { ExpenseCategoryPicker } from '@/components/ExpenseCategoryPicker'
import { pickAutoQuoteId } from '@/domain/fieldFinance'
import { selectOpenSites } from '@/domain/siteStatus'
import { useExpenseCategories } from '@/hooks/useExpenseCategories'
import { useFieldFinance } from '@/hooks/useFieldFinance'
import { useQuotes } from '@/hooks/useQuotes'
import { useSites } from '@/hooks/useSites'
import { useUser } from '@/hooks/useUser'
import { isBrowserOnline } from '@/lib/offlineQueue'
import { taipeiDateString } from '@/lib/time'

type Kind = 'expense' | 'receipt'

export function LiffExpensePage() {
  const { user } = useUser()
  const { sites } = useSites()
  const openSites = useMemo(() => selectOpenSites(sites), [sites])
  const { quotes } = useQuotes(user?.id)
  const { categories, isLoading: categoriesLoading, error: categoriesError } =
    useExpenseCategories(user)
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

  const [kind, setKind] = useState<Kind>('expense')
  const [siteId, setSiteId] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [locationText, setLocationText] = useState('')
  const [spentOn, setSpentOn] = useState(taipeiDateString())
  const [receivedOn, setReceivedOn] = useState(taipeiDateString())
  const [quotationId, setQuotationId] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [isAdvanceExpense, setIsAdvanceExpense] = useState(false)
  const [doneMsg, setDoneMsg] = useState<string | null>(null)

  const busy = isCreatingExpense || isCreatingAdvance || isCreatingReceipt
  const err =
    kind === 'expense'
      ? isAdvanceExpense
        ? createAdvanceError
        : createExpenseError
      : createReceiptError
  const selectedCategory = categories.find((x) => x.id === categoryId) ?? null

  const siteQuotes = useMemo(() => {
    if (!siteId) return []
    return (quotes ?? []).filter(
      (q) =>
        q.projectId === siteId &&
        q.workflowStatus === 'accepted' &&
        !q.deletedAt,
    )
  }, [quotes, siteId])

  useEffect(() => {
    if (!siteId || kind !== 'receipt') {
      setQuotationId('')
      return
    }
    setQuotationId(pickAutoQuoteId(quotes ?? [], siteId) || '')
  }, [siteId, kind, quotes])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setDoneMsg(null)
    const n = Number(amount)
    if (!Number.isFinite(n) || n <= 0) return

    const offline = !isBrowserOnline()
    if (kind === 'expense') {
      if (!selectedCategory) return
      if (isAdvanceExpense) {
        await createAdvance({
          siteId: siteId || null,
          misc: !siteId,
          locationText: locationText.trim() || null,
          item: selectedCategory.name,
          amount: n,
          note: note.trim() || null,
          receiptFiles: files,
        })
        setDoneMsg(`已登記代墊 NT${n.toLocaleString()}`)
      } else {
        await createExpense({
          siteId: siteId || null,
          misc: false,
          locationText: locationText.trim() || null,
          item: selectedCategory.name,
          expenseCategoryId: selectedCategory.id,
          spentOn,
          amount: n,
          note: note.trim() || null,
          receiptFiles: files,
        })
        setDoneMsg(
          offline
            ? `已暫存支出 NT${n.toLocaleString()}（離線，連線後自動同步）`
            : `已送出支出 NT${n.toLocaleString()}`,
        )
      }
    } else {
      await createReceipt({
        siteId: siteId || null,
        misc: false,
        locationText: locationText.trim() || null,
        amount: n,
        sourceNote: note.trim() || null,
        receivedOn,
        quotationId: siteId ? quotationId || null : null,
        proofFiles: files,
      })
      setDoneMsg(
        offline
          ? `已暫存收款 NT$${n.toLocaleString()}（離線，連線後自動同步）`
          : `已送出收款 NT$${n.toLocaleString()}（待確認）`,
      )
    }

    if (kind === 'expense') {
      setCategoryId('')
      setIsAdvanceExpense(false)
    }
    setAmount('')
    setNote('')
    setLocationText('')
    setSpentOn(taipeiDateString())
    setReceivedOn(taipeiDateString())
    setFiles([])
  }

  return (
    <LiffFrame title="記帳" liffEntry="expense">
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
        <form className="panel stack" onSubmit={(e) => void onSubmit(e)}>
          <div className="row" style={{ gap: 8 }}>
            <button
              type="button"
              className={`btn ${kind === 'expense' ? 'btn-primary' : 'btn-ghost'}`}
              style={{ flex: 1 }}
              onClick={() => setKind('expense')}
            >
              支出
            </button>
            <button
              type="button"
              className={`btn ${kind === 'receipt' ? 'btn-primary' : 'btn-ghost'}`}
              style={{ flex: 1 }}
              onClick={() => setKind('receipt')}
            >
              收款
            </button>
          </div>

          {kind === 'expense' ? (
            <section className="expense-category-section stack">
              <div>
                <strong className="expense-category-title">選擇支出項目</strong>
                <p className="muted expense-category-subtitle">
                  點選一個分類後再填寫金額與其他資料。
                </p>
              </div>
              {categoriesLoading ? (
                <div className="empty">載入分類中…</div>
              ) : (
                <ExpenseCategoryPicker
                  categories={categories}
                  value={categoryId}
                  onChange={setCategoryId}
                />
              )}
              {categoriesError ? (
                <p style={{ color: 'var(--danger)', margin: 0 }}>
                  {(categoriesError as Error).message}
                </p>
              ) : null}
            </section>
          ) : null}

          {kind === 'expense' ? (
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
          ) : null}

          <div className="field">
            <label htmlFor="liff-exp-site">工地／案件（選填）</label>
            <select id="liff-exp-site" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              <option value="">不指定工地／案件</option>
              {openSites.map((site) => (
                <option key={site.id} value={site.id}>{site.name}</option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="liff-exp-loc">地點（選填）</label>
            <input
              id="liff-exp-loc"
              value={locationText}
              onChange={(e) => setLocationText(e.target.value)}
              placeholder="例如：中油忠孝站、材料行"
            />
          </div>

          <div className="grid-2">
            <div className="field">
              <label htmlFor="liff-exp-date">
                {kind === 'expense' ? '支出日期' : '收款日期'}
              </label>
              <input
                id="liff-exp-date"
                type="date"
                value={kind === 'expense' ? spentOn : receivedOn}
                onChange={(e) =>
                  kind === 'expense' ? setSpentOn(e.target.value) : setReceivedOn(e.target.value)
                }
                required
              />
            </div>
            <div className="field">
              <label htmlFor="liff-exp-amt">金額</label>
              <input
                id="liff-exp-amt"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="例如 120"
                required
              />
            </div>
          </div>

          {kind === 'receipt' && siteId ? (
            <div className="field">
              <label htmlFor="liff-exp-quote">關聯報價（選填）</label>
              <select
                id="liff-exp-quote"
                value={quotationId}
                onChange={(e) => setQuotationId(e.target.value)}
              >
                <option value="">不關聯（可後補）</option>
                {siteQuotes.map((q) => (
                  <option key={q.id} value={q.id}>{q.quoteNumber} · {q.title}</option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="field">
            <label htmlFor="liff-exp-note">備註（選填）</label>
            <input
              id="liff-exp-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={kind === 'expense' ? '例如：95 無鉛 32 公升' : '例如：先收三萬'}
            />
          </div>

          <div className="field">
            <label htmlFor="liff-exp-file">收據／照片（選填，可多張）</label>
            <input
              id="liff-exp-file"
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
            />
            {files.length > 0 ? (
              <p className="muted" style={{ margin: 0 }}>已選 {files.length} 張</p>
            ) : null}
          </div>

          {err ? (
            <p style={{ color: 'var(--danger)', margin: 0 }}>{(err as Error).message}</p>
          ) : null}

          <button
            type="submit"
            className="clock-btn in"
            disabled={busy || (kind === 'expense' && (!categoryId || categoriesLoading))}
          >
            {busy
              ? '送出中…'
              : kind === 'expense'
                ? isAdvanceExpense
                  ? '登記代墊'
                  : '送出支出'
                : '送出收款'}
          </button>
        </form>
      )}
    </LiffFrame>
  )
}
