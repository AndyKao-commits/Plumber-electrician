import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { clearPostLoginRedirect } from '@/components/RequireAuth'
import { WorkIcon } from '@/components/WorkIcon'
import { useUser } from '@/hooks/useUser'

export function LogoutButton() {
  const { logout, isLoggingOut } = useUser()
  const navigate = useNavigate()
  const [error, setError] = useState('')

  async function onLogout() {
    setError('')
    try {
      await logout()
      clearPostLoginRedirect()
      navigate('/login', { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : '無法確認登出，請重新嘗試')
    }
  }

  return <div className="stack">
    <button className="btn btn-ghost" disabled={isLoggingOut} type="button" onClick={() => void onLogout()}>
      <WorkIcon name="logout" /> {isLoggingOut ? '登出中…' : '登出'}
    </button>
    {error && <p className="operation-feedback is-error" role="alert">{error}</p>}
  </div>
}
