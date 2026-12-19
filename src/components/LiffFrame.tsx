import { workspaceMark } from '@/domain/workspaceIdentity'
import { useWorkspaceOrganization } from '@/hooks/useWorkspaceOrganization'
import { previewOrganizationName } from '@/lib/workspacePreviewTeams'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { WorkIcon, type WorkIconName } from '@/components/WorkIcon'
import { PRODUCT } from '@/domain/rules'
import { isBossLike, roleLevelNameOf } from '@/domain/roleGroups'
import { hasFeature, type FeatureKey } from '@/domain/featureAccess'
import { useUser } from '@/hooks/useUser'
import { useWorkspaceMemberships } from '@/hooks/useWorkspaceMemberships'
import { switchFormalWorkspace } from '@/lib/workspaceSession'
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
  taskStyle = false, titleIcon, titleAside, operationBusy = false,
}: {
  title: string
  children: ReactNode
  feature?: FeatureKey
  showClose?: boolean
  liffEntry?: LiffEntry
  taskStyle?: boolean
  titleIcon?: WorkIconName
  titleAside?: string
  operationBusy?: boolean
}) {
  const inLine = isLikelyLineWebView()
  const { pathname } = useLocation()
  const hub = pathname === '/liff'
  const { user, isFormalMode } = useUser()
  const organizationQuery = useWorkspaceOrganization(user, isFormalMode)
  const organizationName = organizationQuery.data?.name || (isFormalMode ? PRODUCT.name : previewOrganizationName(user?.organizationId))
  const mark = workspaceMark(organizationName)
  const membershipQuery = useWorkspaceMemberships(taskStyle ? user : null, isFormalMode)
  const teams = membershipQuery.isError ? [] : membershipQuery.data?.filter(team => team.id !== user?.organizationId) ?? []
  const teamDialog = useRef<HTMLDialogElement>(null)
  const switchingLock = useRef(false)
  const [switching, setSwitching] = useState(false)
  const [switchError, setSwitchError] = useState('')
  async function switchTeam(id: string) {
    if (switchingLock.current || operationBusy || !isFormalMode || !teams.some(team => team.id === id && team.switchable)) return
    if (!window.confirm('切換團隊後，尚未送出的資料不會保留。確定切換？')) return
    switchingLock.current = true
    setSwitching(true)
    setSwitchError('')
    try { await switchFormalWorkspace(id, liffEntry === 'attendance' ? '/liff/attendance' : '/liff/expense') }
    catch (error) { setSwitchError(error instanceof Error ? error.message : '無法切換團隊'); setSwitching(false); switchingLock.current = false }
  }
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
    <div className={`liff-shell liff-refined${taskStyle ? " liff-task-shell" : ""}`} data-ui-tone={isBossLike(user) ? 'admin' : 'staff'}>
      <header className="liff-top">
        {taskStyle ? <>
          <span className="liff-product"><WorkIcon name="site" /><strong>{PRODUCT.name}</strong></span>
          <button type="button" className="liff-identity liff-task-team" aria-label="查看或切換團隊" aria-haspopup="dialog" disabled={operationBusy || switching} onClick={() => { setSwitchError(''); teamDialog.current?.showModal() }}>
            <span><strong title={organizationName}>{organizationName}</strong><small>{user ? `${user.name} · ${roleLevelNameOf(user)}` : PRODUCT.name}</small></span><WorkIcon name="down" />
          </button>
        </> : <div className="liff-identity">
          <span className="workspace-mark" aria-hidden="true">{mark}</span>
          <div><strong title={organizationName}>{organizationName}</strong><small>{user ? `${user.name} · ${roleLevelNameOf(user)}` : PRODUCT.name}</small></div>
        </div>}
        {inLine && showClose ? <button type="button" className="liff-header-action" aria-label="關閉回聊天室" disabled={closing} onClick={()=>void onClose()}><WorkIcon name="close" /></button> : <Link to="/" className="liff-header-action" aria-label="進入完整版"><WorkIcon name="home" /></Link>}
      </header>
      {taskStyle && <dialog className="workspace-team-sheet liff-team-sheet" ref={teamDialog} aria-labelledby="liff-team-title" onCancel={e=>{if(switching)e.preventDefault()}} onClick={e=>{if(e.target===e.currentTarget && !switching)teamDialog.current?.close()}}>
        <div className="stack"><h2 id="liff-team-title">{teams.some(team => team.switchable) ? '切換團隊' : '目前團隊'}</h2>
          <div className="mock-team-current"><span className="workspace-mark">{mark}</span><div><strong>{organizationName}</strong><small>{user ? roleLevelNameOf(user) : ''}</small></div><WorkIcon name="check" /></div>
          {membershipQuery.isLoading && isFormalMode && <p role="status">讀取可切換團隊…</p>}
          {membershipQuery.isError && <p role="alert">無法讀取團隊清單 <button type="button" className="btn btn-ghost" onClick={()=>void membershipQuery.refetch()}>重試</button></p>}
          {teams.map(team => <button type="button" key={team.id} className="refined-team-card" disabled={switching || operationBusy || !team.switchable} onClick={()=>void switchTeam(team.id)}><span className="workspace-mark">{workspaceMark(team.name ?? '團隊')}</span><span><strong>{team.name ?? '團隊名稱未確認'}</strong><small>{team.role}{team.switchable ? '' : ' · 尚未啟用'}</small></span><WorkIcon name={team.switchable ? 'chevron' : 'lock'} /></button>)}
          {switching && <p role="status">正在安全切換團隊…</p>}
          {switchError && <p role="alert" className="liff-error-note">{switchError}</p>}
          <button type="button" className="btn btn-ghost" disabled={switching} onClick={()=>teamDialog.current?.close()}>關閉</button>
        </div>
      </dialog>}
      {!hub && <div className="liff-page-title">
        {inLine ? <button type="button" className="refined-back" disabled={closing} aria-label="返回聊天室" onClick={()=>void onClose()}><WorkIcon name="back" /></button> : <Link className="refined-back" to="/liff" aria-label="返回 LINE 工作選單"><WorkIcon name="back" /></Link>}
        <h1>{titleIcon && <WorkIcon name={titleIcon} />}{title}</h1>{titleAside && <time className="liff-title-aside">{titleAside}</time>}
      </div>}
      <main className={`liff-main stack${hub ? ' liff-hub-main' : ''}`}>
        {allowed ? children : <section className="panel stack" role="alert"><strong><WorkIcon name="lock" /> 權限不足</strong><p className="muted">此帳號未開放這項功能。</p></section>}
      </main>
      {showClose && !hub && !taskStyle && <footer className="liff-footer">
        {inLine ? <button type="button" className="btn btn-ghost btn-block" disabled={closing} onClick={()=>void onClose()}><WorkIcon name="close" /> {closing ? '關閉中…' : liffReady ? '關閉回聊天室' : '返回聊天室'}</button> : <Link to="/liff" className="btn btn-ghost btn-block"><WorkIcon name="back" /> 返回工作選單</Link>}
      </footer>}
      {closeHint ? <p className="liff-status-note" role="alert">{closeHint}</p> : null}
    </div>
  )
}
