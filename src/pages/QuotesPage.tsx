import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { hasPermission, PERMISSIONS } from '@/domain/permissions'
import { permissionRoleOf } from '@/domain/roleGroups'
import { sumIssuedBillingAmount } from '@/domain/billing'
import { effectiveContractAmountWithChangeOrders } from '@/domain/changeOrders'
import {
  CUSTOMER_ACCEPT_LABELS,
  QUOTE_WORKFLOW_LABELS,
} from '@/domain/quoteWorkflow'
import type { TaxMode } from '@/domain/types'
import { selectOpenSites } from '@/domain/siteStatus'
import { useQuotes } from '@/hooks/useQuotes'
import { useSites } from '@/hooks/useSites'
import { useUser } from '@/hooks/useUser'
import { formatTaipei } from '@/lib/time'

export function QuotesPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const requestedSiteId = searchParams.get('siteId')?.trim() ?? ''
  const { user } = useUser()
  const { sites } = useSites()
  const openSites = useMemo(() => selectOpenSites(sites), [sites])
  const {
    quotes,
    changeOrders,
    billingDocuments,
    isLoading,
    createQuote,
    isCreating,
    createError,
  } = useQuotes(user?.id)

  const effectiveRole = user ? permissionRoleOf(user) : 'member'
  const canCreate =
    Boolean(user) && hasPermission(effectiveRole, PERMISSIONS.QUOTE_CREATE)
  const canExport =
    Boolean(user) &&
    (hasPermission(effectiveRole, PERMISSIONS.QUOTE_EXPORT) ||
      hasPermission(effectiveRole, PERMISSIONS.QUOTE_PUBLISH))

  const formalSites = openSites.filter((s) => s.kind === 'formal')
  const linkedSite = requestedSiteId
    ? sites.find((s) => s.id === requestedSiteId && s.kind === 'formal')
    : undefined
  const scopedSites = requestedSiteId
    ? formalSites.filter((s) => s.id === requestedSiteId)
    : formalSites
  const visibleQuotes = useMemo(
    () => requestedSiteId ? quotes.filter((q) => q.projectId === requestedSiteId) : quotes,
    [quotes, requestedSiteId],
  )
  const visibleQuoteIds = useMemo(
    () => new Set(visibleQuotes.map((q) => q.id)),
    [visibleQuotes],
  )
  const contractTotal = useMemo(
    () =>
      effectiveContractAmountWithChangeOrders({
        quotes: visibleQuotes,
        changeOrders: changeOrders.filter((order) => visibleQuoteIds.has(order.quotationId)),
      }),
    [visibleQuotes, changeOrders, visibleQuoteIds],
  )
  const billedTotal = useMemo(
    () => sumIssuedBillingAmount(billingDocuments.filter((doc) => visibleQuoteIds.has(doc.quotationId))),
    [billingDocuments, visibleQuoteIds],
  )

  const [showCreate, setShowCreate] = useState(Boolean(requestedSiteId))
  const [title, setTitle] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [siteAddress, setSiteAddress] = useState('')
  const [projectId, setProjectId] = useState('')
  const [taxMode, setTaxMode] = useState<TaxMode>('exclusive')
  const [formError, setFormError] = useState<string | null>(null)

  const selectedProjectId =
    projectId && scopedSites.some((s) => s.id === projectId)
      ? projectId
      : (scopedSites[0]?.id ?? '')
  async function onCreate(event: FormEvent) {
    event.preventDefault()
    setFormError(null)
    if (requestedSiteId && !linkedSite) {
      setFormError('找不到指定工程或無權存取')
      return
    }
    if (!selectedProjectId) {
      setFormError(requestedSiteId ? '已結案工程不可新增報價，請先重開工程' : '請先選擇正式工程')
      return
    }
    const site = scopedSites.find((s) => s.id === selectedProjectId)
    const created = await createQuote({
      title,
      taxMode,
      projectId: selectedProjectId,
      customerName: customerName || site?.customerName || '',
      siteAddress: siteAddress || site?.address || '',
    })
    setTitle('')
    setCustomerName('')
    setSiteAddress('')
    setShowCreate(false)
    navigate(`/quotes/${created.id}`)
  }

  return (
    <div className="stack fade-up">
      <section className="panel stack">
        <div className="row between">
          <strong>{requestedSiteId ? `本案報價 · ${linkedSite?.name ?? '指定工程'}` : '報價案件'}</strong>
          {requestedSiteId ? <Link to="/quotes">查看全部報價</Link> : null}
        </div>
        {requestedSiteId && !linkedSite ? <p role="alert">找不到指定工程或無權存取。</p> : null}
        {linkedSite && scopedSites.length === 0 ? <p>此工地已結案；可查看歷史報價，重開工程後才可新增。</p> : null}
        <div className="site-link">
          <p>有效合約金額</p>
          <h3>NT${contractTotal.toLocaleString()}</h3>
          <p className="muted" style={{ margin: '6px 0 0' }}>
            已開立請款 NT${billedTotal.toLocaleString()}
          </p>
        </div>
        {canCreate && (!requestedSiteId || scopedSites.length > 0) ? (
          <button
            type="button"
            className="btn btn-steel"
            onClick={() => setShowCreate((v) => !v)}
          >
            {showCreate ? '收合建立表單' : '新增報價案件'}
          </button>
        ) : null}
      </section>

      {showCreate && (!requestedSiteId || scopedSites.length > 0) ? (
        <section className="panel stack">
          <strong>新增報價案件</strong>
          <form className="stack" onSubmit={(e) => void onCreate(e)}>
            <div className="field">
              <label htmlFor="q-title">案件名稱</label>
              <input
                id="q-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                placeholder="例如：浴室整修報價"
              />
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="q-customer">客戶名稱</label>
                <input
                  id="q-customer"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="可之後再補"
                />
              </div>
              <div className="field">
                <label htmlFor="q-addr">工地地址</label>
                <input
                  id="q-addr"
                  value={siteAddress}
                  onChange={(e) => setSiteAddress(e.target.value)}
                />
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="q-tax">稅務模式</label>
                <select
                  id="q-tax"
                  value={taxMode}
                  onChange={(e) => setTaxMode(e.target.value as TaxMode)}
                >
                  <option value="exclusive">未稅＋另計稅</option>
                  <option value="inclusive">含稅</option>
                  <option value="zero">免稅／零稅率</option>
                </select>
              </div>
            </div>
              <div className="field">
                <label htmlFor="q-project">工程</label>
                <select
                  id="q-project"
                  value={selectedProjectId}
                  onChange={(e) => {
                    setProjectId(e.target.value)
                    const s = scopedSites.find((x) => x.id === e.target.value)
                    if (s) {
                      if (!customerName) setCustomerName(s.customerName || '')
                      if (!siteAddress) setSiteAddress(s.address || '')
                    }
                  }}
                  required
                  disabled={scopedSites.length === 0}
                >
                  {scopedSites.length === 0 ? (
                    <option value="">尚無正式工程</option>
                  ) : null}
                  {scopedSites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            {formError ? (
              <p style={{ color: 'var(--danger)', margin: 0 }}>{formError}</p>
            ) : null}
            {createError ? (
              <p style={{ color: 'var(--danger)', margin: 0 }}>
                {(createError as Error).message}
              </p>
            ) : null}
            <button
              className="btn btn-steel btn-block"
              type="submit"
              disabled={isCreating}
            >
              {isCreating ? '建立中…' : '建立並進入案件'}
            </button>
          </form>

        </section>
      ) : null}

      <section className="panel stack">
        <strong>案件列表</strong>
        {isLoading ? <p className="muted">載入中…</p> : null}
        {visibleQuotes.length === 0 ? (
          <div className="empty">尚無報價案件</div>
        ) : (
          <div className="stack">
            {visibleQuotes.map((q) => (
              <div key={q.id} className="site-link stack">
                <div className="row between">
                  <span className="badge steel">
                    {QUOTE_WORKFLOW_LABELS[q.workflowStatus]}
                  </span>
                  <span className={`badge ${q.workflowStatus === 'accepted' ? 'ok' : q.workflowStatus === 'rejected' ? 'danger' : q.workflowStatus === 'cancelled' ? 'cancel' : q.workflowStatus === 'editing' ? '' : 'pending'}`}>
                    {CUSTOMER_ACCEPT_LABELS[q.workflowStatus]}
                  </span>
                </div>
                <h3 style={{ margin: 0 }}>{q.title}</h3>
                <p className="muted" style={{ margin: 0 }}>
                  {q.quoteNumber}
                  {q.currentVersion > 0 ? ` · v${q.currentVersion}` : ''}
                </p>
                <p style={{ margin: 0 }}>
                  客戶：{q.customerName || '—'}
                  <br />
                  地址：{q.siteAddress || '—'}
                  <br />
                  總額：NT${q.amountAfterTax.toLocaleString()}
                  <br />
                  更新：{formatTaipei(q.updatedAt, 'MM/dd HH:mm')}
                </p>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <Link className="btn btn-steel" to={`/quotes/${q.id}`}>
                    進入案件
                  </Link>
                  {canExport ? (
                    <Link className="btn btn-ghost" to={`/quotes/${q.id}?export=1`}>
                      匯出報價
                    </Link>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
