import { useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { hasFeature } from '@/domain/featureAccess'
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
import { WorkIcon } from '@/components/WorkIcon'

export function QuotesPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const requestedSiteId = searchParams.get('siteId')?.trim() ?? ''
  const { user } = useUser()
  const { sites, isLoading: sitesLoading, error: sitesError } = useSites()
  const openSites = useMemo(() => selectOpenSites(sites), [sites])
  const {
    quotes,
    changeOrders,
    billingDocuments,
    isLoading, listError, billingLoading, billingError, refreshing, billingRefreshing,
    createQuote,
    isCreating,
    createError,
  } = useQuotes(hasFeature(user, 'quotes') ? user?.id : undefined)

  const canAccess = hasFeature(user, 'quotes')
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
    () => quotes.filter(q => q.organizationId === user?.organizationId && (!requestedSiteId || q.projectId === requestedSiteId)),
    [quotes, requestedSiteId, user?.organizationId],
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

  const [tab, setTab] = useState<'quotes' | 'billing'>('quotes')
  const [query, setQuery] = useState('')
  const filteredQuotes = visibleQuotes.filter(q => (tab === 'quotes' || q.workflowStatus === 'accepted' || billingDocuments.some(doc => doc.quotationId === q.id)) && [q.title, q.customerName, q.siteAddress, q.quoteNumber].some(value => value?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())))
  const [showCreate, setShowCreate] = useState(Boolean(requestedSiteId))
  const [title, setTitle] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [siteAddress, setSiteAddress] = useState('')
  const [projectId, setProjectId] = useState('')
  const [taxMode, setTaxMode] = useState<TaxMode>('exclusive')
  const [formError, setFormError] = useState<string | null>(null)
  const createLock = useRef(false)
  const readError = listError || (tab === 'billing' ? billingError : null)
  const reading = isLoading || (tab === 'billing' && billingLoading)
  const dataReady = !reading && !readError
  const formBusy = isCreating || sitesLoading || Boolean(sitesError) || refreshing || Boolean(listError) || !canCreate

  const selectedProjectId =
    projectId ? (scopedSites.some(s => s.id === projectId) ? projectId : '') : (scopedSites[0]?.id ?? '')
  const selectedSite = scopedSites.find(s => s.id === selectedProjectId)
  async function onCreate(event: FormEvent) {
    event.preventDefault()
    if (createLock.current || formBusy || !canAccess) return
    setFormError(null)
    if (requestedSiteId && !linkedSite) {
      setFormError('找不到指定工程或無權存取')
      return
    }
    if (!selectedProjectId) {
      setFormError(requestedSiteId ? '已結案工程不可新增報價，請先重開工程' : '請先選擇正式工程')
      return
    }
    if (!title.trim()) { setFormError('請填寫案件名稱'); return }
    createLock.current = true
    try {
    const created = await createQuote({
      title,
      taxMode,
      projectId: selectedProjectId,
      customerName: customerName.trim() || selectedSite?.customerName || '',
      siteAddress: siteAddress.trim() || selectedSite?.address || '',
    })
    setTitle('')
    setCustomerName('')
    setSiteAddress('')
    setShowCreate(false)
    navigate(`/quotes/${created.id}`)
    } catch (error) { setFormError(error instanceof Error ? error.message : '建立報價失敗') }
    finally { createLock.current = false }
  }

  if (!canAccess) return <section className="panel stack"><strong>報價與請款</strong><p role="alert">目前沒有報價功能權限。</p><Link to="/more">返回更多</Link></section>

  return (
    <div className="stack fade-up workspace-quotes">
      <section className="workspace-page-heading">
        <div className="row between">
          <h1 className="refined-heading"><WorkIcon name="document" />{requestedSiteId ? '本案報價與請款' : '報價與請款'}</h1>
          {requestedSiteId ? <Link to="/quotes">全部報價</Link> : null}
        </div>
        {linkedSite ? <p className="muted">{linkedSite.name}</p> : null}
        {requestedSiteId && !sitesLoading && !sitesError && !linkedSite ? <p role="alert">找不到指定工程或無權存取。</p> : null}
        {linkedSite && !sitesLoading && scopedSites.length === 0 ? <p>此工地已結案；可查看歷史報價，重開工程後才可新增。</p> : null}
        <nav className="workspace-segments" aria-label="報價與請款">
          <button type="button" aria-pressed={tab === 'quotes'} className={tab === 'quotes' ? 'is-active' : ''} onClick={() => setTab('quotes')}>報價案件</button>
          <button type="button" aria-pressed={tab === 'billing'} className={tab === 'billing' ? 'is-active' : ''} onClick={() => setTab('billing')}>請款管理</button>
        </nav>
        {tab === 'billing' && dataReady && <div className="workspace-quote-amounts">
          <div><small>有效合約金額</small><strong>NT$ {contractTotal.toLocaleString()}</strong></div>
          <div><small>已開立請款</small><strong>NT$ {billedTotal.toLocaleString()}</strong></div>
        </div>}
        {tab === 'quotes' && canCreate && (!requestedSiteId || scopedSites.length > 0) ? (
          <button type="button" className="btn btn-primary btn-block" disabled={formBusy} onClick={() => setShowCreate(v => !v)}>
            {showCreate ? '收合建立表單' : '＋ 新增報價案件'}
          </button>
        ) : null}
        <div className="workspace-search refined-quote-search"><WorkIcon name="search" /><input type="search" aria-label="搜尋報價" placeholder="搜尋案件、客戶、工地或報價編號" value={query} onChange={e => setQuery(e.target.value)} /></div>
      </section>

      {tab === 'quotes' && canCreate && showCreate && (!requestedSiteId || scopedSites.length > 0) ? (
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
                  placeholder={selectedSite?.customerName || '可之後再補'}
                />
              </div>
              <div className="field">
                <label htmlFor="q-addr">工地地址</label>
                <input
                  id="q-addr"
                  placeholder={selectedSite?.address || '可之後再補'}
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
                    // Never carry a previous project's customer/address to another project.
                    setCustomerName('')
                    setSiteAddress('')
                  }}
                  required
                  disabled={scopedSites.length === 0 || formBusy}
                >
                  {!selectedProjectId ? (
                    <option value="">{sitesLoading ? '載入工程中…' : scopedSites.length ? '請重新選擇工程' : '尚無正式工程'}</option>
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
              disabled={formBusy || !selectedProjectId}
            >
              {isCreating ? '建立中…' : '建立並進入案件'}
            </button>
          </form>

        </section>
      ) : null}

      <section className="stack">
        {sitesError && <p role="alert" className="operation-feedback is-error">{sitesError.message}</p>}
        {readError ? <p role="alert" className="operation-feedback is-error">{readError.message}，請重新整理。</p> : reading ? <p className="muted" role="status">載入中…</p> : null}
        {dataReady && filteredQuotes.length === 0 ? <div className="panel empty">{query.trim() ? '沒有符合的案件' : tab === 'billing' ? '尚無可請款案件' : '尚無報價案件'}</div> : null}
        {dataReady && filteredQuotes.map(q => (
          <article aria-busy={refreshing || (tab === 'billing' && billingRefreshing)} key={q.id} className="panel stack workspace-quote-card">
            <div className="row between">
              <h2>{q.title}</h2>
              <span className={`badge ${q.workflowStatus === 'accepted' ? 'ok' : q.workflowStatus === 'rejected' ? 'danger' : q.workflowStatus === 'cancelled' ? 'cancel' : 'pending'}`}>{CUSTOMER_ACCEPT_LABELS[q.workflowStatus]}</span>
            </div>
            <div className="workspace-quote-info">
              <span><WorkIcon name="person" />客戶：{q.customerName || '未填寫客戶'}</span>
              <span><WorkIcon name="pin" />工地：{q.siteAddress || '未填寫地址'}</span>
              <span><WorkIcon name="document" />{q.quoteNumber}{q.currentVersion > 0 ? ` · v${q.currentVersion}` : ''} · {QUOTE_WORKFLOW_LABELS[q.workflowStatus]}</span>
            </div>
            <div className="row between workspace-quote-card-total"><small>{tab === 'billing' ? '已開立請款' : '報價總額'}</small><strong>NT$ {(tab === 'billing' ? sumIssuedBillingAmount(billingDocuments.filter(doc => doc.quotationId === q.id)) : q.amountAfterTax).toLocaleString()}</strong></div>
            <div className="workspace-quote-card-actions">
              <Link className="btn btn-primary" to={`/quotes/${q.id}${tab === 'billing' ? '?tab=billing' : ''}`}>{tab === 'billing' ? '請款管理' : '進入案件'}</Link>
              {tab === 'quotes' && canExport ? <Link className="btn btn-ghost" to={`/quotes/${q.id}?export=1`}>匯出</Link> : null}
            </div>
            <small className="muted">更新：{formatTaipei(q.updatedAt, 'MM/dd HH:mm')}</small>
          </article>
        ))}
      </section>
    </div>
  )
}
