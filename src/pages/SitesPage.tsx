import { useMemo, useState, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useUser } from '@/hooks/useUser'
import { isBossLike } from '@/domain/roleGroups'
import { hasFeature } from '@/domain/featureAccess'
import { isFormalMode } from '@/lib/dataMode'
import { PendingSiteCleanupPanel } from '@/components/PendingSiteCleanupPanel'
import { SITE_STATUS_LABELS, isOpenSiteStatus } from '@/domain/siteStatus'
import type { ProjectKind } from '@/domain/types'
import { useSites } from '@/hooks/useSites'
import { WorkIcon } from '@/components/WorkIcon'

type ListTab = 'open' | 'closed'

export function SitesPage() {
  const { sites, createSite, isCreating, isLoading, error } = useSites()
  const { user } = useUser()
  const location = useLocation()
  const purgeMessage = (location.state as { purgeMessage?: unknown } | null)?.purgeMessage
  const [name, setName] = useState('')
  const [kind, setKind] = useState<ProjectKind>('formal')
  const [address, setAddress] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [tab, setTab] = useState<ListTab>('open')
  const [search, setSearch] = useState('')
  const [formError, setFormError] = useState('')

  const openSites = useMemo(
    () => sites.filter((s) => isOpenSiteStatus(s.status)),
    [sites],
  )
  const closedSites = useMemo(
    () => sites.filter((s) => s.status === 'closed'),
    [sites],
  )
  const visible = (tab === 'open' ? openSites : closedSites).filter(site =>
    [site.name, site.customerName, site.address].some(value => value?.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())),
  )

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) return
    setFormError('')
    try {
      await createSite({ name, kind, address, customerName })
    } catch (error) {
      setFormError(error instanceof Error ? error.message : '無法建立工地')
      return
    }
    setName('')
    setAddress('')
    setCustomerName('')
    setKind('formal')
    setShowForm(false)
    setTab('open')
    setSearch('')
  }

  return (
    <div className="stack fade-up workspace-sites">
      {typeof purgeMessage === 'string' ? <div className="panel" role="status">{purgeMessage}</div> : null}
      {isFormalMode() && user && isBossLike(user) && hasFeature(user, 'site_delete') ? <PendingSiteCleanupPanel key={user.id} actor={user} /> : null}
      <section className="workspace-page-heading">
        <div className="row between">
          <div>
            <h1>工地管理</h1>
            <p className="muted">工程案件與臨時維修</p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setShowForm((v) => !v)}
          >
            {showForm ? '取消' : '＋ 新增工地'}
          </button>
        </div>

        <div className="workspace-site-filters" aria-label="案件狀態">
          <button
            type="button"
            className={tab === 'open' ? 'is-active' : ''}
            aria-pressed={tab === 'open'}
            onClick={() => setTab('open')}
          >
            <span>未結案</span><strong>{isLoading || error ? '—' : openSites.length}</strong>
          </button>
          <button
            type="button"
            className={tab === 'closed' ? 'is-active' : ''}
            aria-pressed={tab === 'closed'}
            onClick={() => setTab('closed')}
          >
            <span>已結案</span><strong>{isLoading || error ? '—' : closedSites.length}</strong>
          </button>
        </div>
        <div className="workspace-search">
          <input type="search" aria-label="搜尋工地" placeholder="搜尋名稱、客戶或地址" value={search} onChange={event => setSearch(event.target.value)} />
        </div>
      </section>

        {showForm ? (
          <form className="panel stack" onSubmit={onSubmit}>
            <h2 className="workspace-section-title">新增工地</h2>
            <div className="field">
              <label htmlFor="site-name">工地／案件名稱</label>
              <input
                id="site-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：忠孝東路住家整修"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="site-kind">類型</label>
              <select
                id="site-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as ProjectKind)}
              >
                <option value="formal">正式工程</option>
                <option value="repair">臨時維修</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="site-customer">客戶</label>
              <input
                id="site-customer"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="客戶名稱"
              />
            </div>
            <div className="field">
              <label htmlFor="site-address">地址</label>
              <input
                id="site-address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="工地地址"
              />
            </div>
            {formError ? <p role="alert" style={{ color: 'var(--danger)' }}>{formError}</p> : null}
            <button className="btn btn-primary btn-block" type="submit" disabled={isCreating}>
              {isCreating ? '建立中…' : '建立工地'}
            </button>
          </form>
        ) : null}

      <section className="stack">
        {isLoading ? <div className="empty">載入工地…</div> : null}
        {error ? <div className="panel empty" role="alert">無法載入工地：{error.message}</div> : null}
        {!isLoading && !error && visible.length === 0 ? (
          <div className="panel empty">
            {search.trim() ? '找不到符合的工地。' : tab === 'open' ? '尚無未結案工地。' : '尚無已結案工地。'}
          </div>
        ) : null}
        {visible.map((site) => (
          <Link key={site.id} className="workspace-site-card panel" to={`/sites/${site.id}`}>
            <div className="workspace-site-card-top">
              <span className="workspace-menu-icon"><WorkIcon name="site" /></span>
              <div className="workspace-site-card-title"><h2>{site.name}</h2>
              <span className="badge steel">
                {site.kind === 'formal' ? '正式工程' : '臨時維修'}
              </span>
              </div>
              <span className={`badge ${site.status === 'closed' ? 'cancel' : site.status === 'pending_close' || site.status === 'warranty' ? 'pending' : 'ok'}`}>
                {SITE_STATUS_LABELS[site.status]}
              </span>
            </div>
            <div className="workspace-site-card-info">
              {site.customerName ? <span><WorkIcon name="person" />{site.customerName}</span> : null}
              <span><WorkIcon name="pin" />{site.address || '尚未填寫地址'}</span>
              <WorkIcon name="chevron" />
            </div>
          </Link>
        ))}
      </section>
    </div>
  )
}
