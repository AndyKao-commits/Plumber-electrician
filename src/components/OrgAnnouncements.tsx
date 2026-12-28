import { WorkIcon } from '@/components/WorkIcon'
import { RefinedTitle, PlatformBanner } from '@/components/RefinedPage'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation } from 'react-router-dom'
import { useUser } from '@/hooks/useUser'
import { isBossLike } from '@/domain/roleGroups'
import { supabase } from '@/lib/supabase'
import { runOnlineOperation } from '@/lib/onlineOperation'

type Announcement = { id: string; title: string; body: string; published_at: string }
const key = (userId: string) => ['org-announcement', userId] as const
function client() {
  if (!supabase) throw new Error('目前無法連線')
  return supabase
}
async function currentAnnouncement(): Promise<Announcement | null> {
  const { data, error } = await client().from('org_announcements').select('id,title,body,published_at').is('withdrawn_at', null).maybeSingle()
  if (error) throw error
  return data as Announcement | null
}
export function isAnnouncementRoute(path: string) {
  return !/^\/liff(?:\/|$)/.test(path) && path !== '/attendance' && path !== '/login' && path !== '/change-password' && path !== '/line-bind-callback'
}
export function AnnouncementPopup() {
  const { user, isLoading, isFormalMode } = useUser()
  const location = useLocation()
  if (isLoading || !user || user.mustChangePassword || !isFormalMode || !isAnnouncementRoute(location.pathname)) return null
  return <AnnouncementSession key={user.id} userId={user.id} />
}
function AnnouncementSession({ userId }: { userId: string }) {
  const query = useQuery({
    queryKey: [...key(userId), 'popup'],
    queryFn: async () => {
      const announcement = await currentAnnouncement()
      if (!announcement) return null
      const { data, error } = await client().from('org_announcement_dismissals').select('announcement_id').eq('user_id', userId).eq('announcement_id', announcement.id).maybeSingle()
      if (error) throw error
      return data ? null : announcement
    },
    retry: false,
  })
  const [closed, setClosed] = useState<string[]>([])
  const a = query.data
  if (query.isError || !a || closed.includes(a.id)) return null
  return <AnnouncementDialog key={a.id} announcement={a} onClose={() => setClosed(previous => [...previous, a.id])} />
}
function AnnouncementDialog({ announcement, onClose }: { announcement: Announcement; onClose: () => void }) {
  const [hide, setHide] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = dialog.current
    node?.showModal()
    return () => { node?.close() }
  }, [])
  async function close() {
    if (lock.current) return
    if (!hide) { onClose(); return }
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await runOnlineOperation(async assertConnected => {
        assertConnected()
        const { error: err } = await client().rpc('dismiss_org_announcement', { p_id: announcement.id })
        if (err) throw err
      })
      onClose()
    } catch {
      setError('無法儲存不再顯示設定，請重試或取消勾選後關閉。')
    } finally { lock.current = false; setBusy(false) }
  }
  return <dialog ref={dialog} aria-labelledby="org-announcement-title" onCancel={e => { e.preventDefault(); void close() }} className="panel stack" style={{ width: 'min(480px, calc(100% - 32px))', maxHeight: '85dvh', overflowY: 'auto', margin: 'auto', border: '1px solid #E3EAED', borderRadius: 12, padding: 20, background: '#FFFFFF', color: '#17303D' }}>
    <strong>最新公告</strong>
    <h2 id="org-announcement-title" style={{ margin: 0, overflowWrap: 'anywhere' }}>{announcement.title}</h2>
    <p className="muted" style={{ margin: 0 }}>{new Date(announcement.published_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}</p>
    <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{announcement.body}</p>
    <label className="row" style={{ minHeight: 44, alignItems: 'center', gap: 8 }}>
      <input type="checkbox" checked={hide} disabled={busy} onChange={e => setHide(e.target.checked)} style={{ width: 22, height: 22, minHeight: 0 }} /> 不再顯示此公告
    </label>
    {error && <p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
    <button type="button" className="btn btn-steel" disabled={busy} onClick={() => void close()}>{busy ? '儲存中…' : '關閉'}</button>
  </dialog>
}
export function AnnouncementAdmin() {
  const { user, isFormalMode } = useUser()
  const allowed = isBossLike(user) && isFormalMode
  const qc = useQueryClient()
  const q = useQuery({ queryKey: [...key(user?.id ?? ''), 'admin'], queryFn: currentAnnouncement, enabled: allowed, retry: false })
  const [showEditor,setShowEditor] = useState(false)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const lock = useRef(false)
  const pendingId = useRef<{ title: string; body: string; id: string } | null>(null)
  async function publish(e: FormEvent) {
    e.preventDefault()
    if (!user || !allowed || lock.current || !title.trim() || !body.trim()) return
    if (!window.confirm('發布後，所有成員下次進入一般網站時將看到新公告，確定發布？')) return
    const input = { title: title.trim(), body: body.trim() }
    if (!pendingId.current || pendingId.current.title !== input.title || pendingId.current.body !== input.body) pendingId.current = { ...input, id: crypto.randomUUID() }
    const id = pendingId.current.id
    await submit(async () => {
      const { error: err } = await client().rpc('publish_org_announcement', { p_title: input.title, p_body: input.body, p_id: id })
      if (err) throw err
      pendingId.current = null
      setTitle(''); setBody(''); setShowEditor(false)
    }, '公告已發布')
  }
  async function submit(work: () => Promise<void>, success: string) {
    if (!user || !allowed || lock.current) return
    lock.current = true; setBusy(true); setMessage(''); setError('')
    try {
      await runOnlineOperation(async assertConnected => { assertConnected(); await work() })
      setMessage(success)
      await qc.invalidateQueries({ queryKey: key(user.id) })
    } catch { setError('操作未確認完成，請重新整理確認目前公告後再試。') }
    finally { lock.current = false; setBusy(false) }
  }
  if (!isBossLike(user)) return <section className="panel">權限不足</section>
  return <div className="stack mock-workspace mock-announcements">
    <PlatformBanner />
    <RefinedTitle title="公告管理"><button className="btn btn-steel" type="button" onClick={()=>setShowEditor(v=>!v)}><WorkIcon name={showEditor?'close':'plus'} /> {showEditor?'取消':'新增公告'}</button></RefinedTitle>
    {!allowed && <p className="muted">目前沒有操作權限或無法確認正式連線。</p>}
    <section className="refined-announcement-list stack">
    {q.isLoading ? <p>載入中…</p> : q.isError ? <p role="alert">公告載入失敗，請重新整理。</p> : q.data ? <article className="panel stack mock-announcement-row refined-announcement-card">
      <div className="row between"><strong><WorkIcon name="megaphone" /> {q.data.title}</strong><span className="badge ok">公告中</span></div><small className="muted">{new Date(q.data.published_at).toLocaleString("zh-TW",{timeZone:"Asia/Taipei"})}</small>
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{q.data.body}</p>
      <div className="refined-announcement-actions"><button type="button" className="btn btn-ghost" disabled={busy} onClick={() => { const id = q.data?.id; if (id && window.confirm('確定撤下目前公告？')) void submit(async () => { const { error: err } = await client().rpc('withdraw_org_announcement', { p_id: id }); if (err) throw err }, '公告已撤下') }}><WorkIcon name="close" /> 撤下公告</button>
      <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => { setTitle(q.data?.title ?? ''); setBody(q.data?.body ?? ''); setShowEditor(true) }}><WorkIcon name="edit" /> 編輯新公告</button></div>
    </article> : <p className="muted">目前沒有公告</p>}
    </section>
    {showEditor && <form className="panel stack mock-form" onSubmit={e => void publish(e)}>
      <strong>新增公告</strong><p className="muted">發布新公告將取代目前公告，不會傳送 LINE 訊息。</p>
      <div className="field"><label htmlFor="announcement-title">公告標題</label><input id="announcement-title" maxLength={100} required disabled={busy} value={title} onChange={e => setTitle(e.target.value)} /></div>
      <div className="field"><label htmlFor="announcement-body">公告內容</label><textarea id="announcement-body" rows={5} maxLength={5000} required disabled={busy} value={body} onChange={e => setBody(e.target.value)} /></div>
      <button className="btn btn-steel" type="submit" disabled={!allowed || busy || q.isLoading || q.isError || !title.trim() || !body.trim()}>{busy ? '處理中…' : '發布公告'}</button>
    </form>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
  </div>
}
