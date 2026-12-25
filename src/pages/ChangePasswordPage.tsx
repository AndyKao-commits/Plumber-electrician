import { useState, type FormEvent } from 'react'
import { Navigate } from 'react-router-dom'
import { useUser } from '@/hooks/useUser'
import { toUserMessage } from '@/lib/errors'
import { isFormalMode } from '@/lib/dataMode'
import { isBrowserOnline } from '@/lib/connectivity'
import { isCanonicalWorkspaceCandidate } from '@/lib/supabaseConfig'
import { supabaseRepos } from '@/lib/supabaseRepos'

export function ChangePasswordPage() {
  const { user, refetch, isLoading, isError } = useUser()
  const candidate = isCanonicalWorkspaceCandidate()
  const [currentPassword, setCurrentPassword] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (isLoading) return <div className="empty">載入中…</div>
  if (candidate && isError) return <section className="panel stack" role="alert"><p>暫時無法確認首次登入狀態</p><button type="button" className="btn" onClick={()=>void refetch()}>重新讀取</button></section>
  if (!user) return <Navigate to="/login" replace />
  if (!user.mustChangePassword) return <Navigate to="/" replace />

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError(null)
    if (!isBrowserOnline()) {
      setError('目前網路未連線，請重新連線後再操作')
      return
    }
    if (password.length < 6) {
      setError('新密碼至少 6 碼')
      return
    }
    if (password !== confirm) {
      setError('兩次密碼不一致')
      return
    }
    if (user?.phone && password === user.phone.replace(/\D/g, '')) {
      setError('請勿繼續使用電話當作密碼，請設定新密碼')
      return
    }
    if (user?.loginId && password === user.loginId) {
      setError('請勿繼續使用預設帳號當作密碼，請設定新密碼')
      return
    }
    if (!isFormalMode()) {
      setError('系統連線設定異常，無法更改密碼')
      return
    }
    if(candidate && (!currentPassword || currentPassword===password || new TextEncoder().encode(password).byteLength>72)){
      setError('請設定不同的新密碼（最多 72 位元組）')
      return
    }
    setBusy(true)
    if(candidate){setCurrentPassword('');setPassword('');setConfirm('')}
    try {
      await supabaseRepos.changeOwnPassword(password, candidate ? currentPassword : undefined)
      if(candidate){window.location.replace('/login');return}
      await refetch()
    } catch (err) {
      setError(toUserMessage(err, '更改密碼失敗'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-page">
      <div className="login-card stack fade-up">
        <section className="panel stack">
          <strong>首次登入：請更改密碼</strong>
          <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
            {candidate ? '請設定個人密碼。改密後所有舊登入將失效，請使用新密碼重新登入。' : '請設定個人密碼後才能繼續使用。'}
          </p>
          <form className="stack" onSubmit={(e) => void onSubmit(e)}>
            {candidate && <div className="field">
              <label htmlFor="current-password">目前密碼</label>
              <input id="current-password" type="password" autoComplete="current-password"
                value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)} required disabled={busy}/>
            </div>}
            <div className="field">
              <label htmlFor="new-password">新密碼（至少 6 碼）</label>
              <input
                id="new-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                disabled={candidate && busy}
              />
            </div>
            <div className="field">
              <label htmlFor="confirm-password">確認新密碼</label>
              <input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                minLength={6}
                disabled={candidate && busy}
              />
            </div>
            {error ? (
              <p style={{ color: 'var(--danger)', margin: 0 }}>{error}</p>
            ) : null}
            <button className="btn btn-steel btn-block" type="submit" disabled={busy}>
              {busy ? '儲存中…' : candidate ? '儲存新密碼並重新登入' : '儲存新密碼並進入'}
            </button>
          </form>
          {candidate && <button type="button" className="btn btn-block" disabled={busy} onClick={async()=>{
            try{await supabaseRepos.signOut();window.location.replace('/login')}
            catch(err){setError(toUserMessage(err,'登出失敗'))}
          }}>返回登入</button>}
        </section>
      </div>
    </div>
  )
}
