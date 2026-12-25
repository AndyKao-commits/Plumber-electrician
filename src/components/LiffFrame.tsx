import { useVerifiedLiffEpoch } from '@/components/CandidateLiffGate'
import { workspaceMark } from '@/domain/workspaceIdentity'
import { useWorkspaceOrganization } from '@/hooks/useWorkspaceOrganization'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { WorkIcon } from '@/components/WorkIcon'
import { PRODUCT } from '@/domain/rules'
import { isBossLike, roleLevelNameOf } from '@/domain/roleGroups'
import { hasFeature, type FeatureKey } from '@/domain/featureAccess'
import { useUser } from '@/hooks/useUser'
import {
  closeLiffWindow,
  ensureLiffReady,
  isLiffConfigured,
  isLikelyLineWebView,
  type LiffEntry,
} from '@/lib/liffApp'

/** LINE workspace: use the logged-in identity, without pretending to switch organizations. */
export function LiffFrame({
  title, children, feature, showClose = true, liffEntry = 'hub',
}: {
  title: string
  children: ReactNode
  feature?: FeatureKey
  showClose?: boolean
  liffEntry?: LiffEntry
}) {
  const inLine = isLikelyLineWebView()
  const { pathname } = useLocation()
  const hub = pathname === '/liff'
  const epoch=useVerifiedLiffEpoch()
  const hubLink=epoch?'/liff?ws='+epoch:'/liff'
  const { user, isFormalMode } = useUser()
  const organizationQuery = useWorkspaceOrganization(user, isFormalMode)
  const organizationName = organizationQuery.data?.name || PRODUCT.name
  const mark = workspaceMark(organizationName)
  const [liffReady, setLiffReady] = useState(false)
  const [closing, setClosing] = useState(false)
  const [closeHint, setCloseHint] = useState<string | null>(null)

  useEffect(() => {
    if (!isLiffConfigured(liffEntry)) return
    let cancelled = false
    void ensureLiffReady(liffEntry).then((ok) => {
      if (!cancelled) setLiffReady(ok)
    })
    return () => { cancelled = true }
  }, [liffEntry])

  async function onClose() {
    setClosing(true)
    setCloseHint(null)
    const result = await closeLiffWindow(liffEntry)
    if (!result.ok) {
      setCloseHint(result.reason ?? '無法關閉')
      setClosing(false)
    }
  }
  const allowed = !feature || hasFeature(user, feature)
  return (
    <div className="liff-shell liff-refined" data-ui-tone={isBossLike(user) ? 'admin' : 'staff'}>
      <header className="liff-top">
        <div className="liff-identity">
          <span className="workspace-mark" aria-hidden="true">{mark}</span>
          <div><strong title={organizationName}>{organizationName}</strong><small>{user ? `${user.name} · ${roleLevelNameOf(user)}` : PRODUCT.name}</small></div>
        </div>
        {inLine && showClose ? <button type="button" className="liff-header-action" aria-label="關閉回聊天室" disabled={closing} onClick={()=>void onClose()}><WorkIcon name="close" /></button> : <Link to="/" className="liff-header-action" aria-label="進入完整版"><WorkIcon name="home" /></Link>}
      </header>
      {!hub && <div className="liff-page-title">
        {inLine ? <button type="button" className="refined-back" disabled={closing} aria-label="返回聊天室" onClick={()=>void onClose()}><WorkIcon name="back" /></button> : <Link className="refined-back" to={hubLink} aria-label="返回 LINE 工作選單"><WorkIcon name="back" /></Link>}
        <h1>{title}</h1>
      </div>}
      <main className={`liff-main stack${hub ? ' liff-hub-main' : ''}`}>
        {allowed ? children : <section className="panel stack" role="alert"><strong><WorkIcon name="lock" /> 權限不足</strong><p className="muted">此帳號未開放這項功能。</p></section>}
      </main>
      {showClose && !hub && <footer className="liff-footer">
        {inLine ? <button type="button" className="btn btn-ghost btn-block" disabled={closing} onClick={()=>void onClose()}><WorkIcon name="close" /> {closing ? '關閉中…' : liffReady ? '關閉回聊天室' : '返回聊天室'}</button> : <Link to={hubLink} className="btn btn-ghost btn-block"><WorkIcon name="back" /> 返回工作選單</Link>}
      </footer>}
      {closeHint ? <p className="liff-status-note" role="alert">{closeHint}</p> : null}
    </div>
  )
}
