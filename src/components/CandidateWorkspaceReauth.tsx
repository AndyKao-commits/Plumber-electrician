import type { FormEvent } from 'react'
import type { WorkspaceReauth } from '@/lib/workspaceSession'

// Only rendered by the loopback candidate. No credentials persisted in React
// state, URL, storage or query cache. Clear form before dispatch.
export function CandidateWorkspaceReauth({busy,onCancel,onSubmit}:{busy:boolean;onCancel:()=>void;onSubmit:(reauth:WorkspaceReauth)=>void}) {
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    const form=e.currentTarget
    const password=String(new FormData(form).get('password')??'')
    form.reset()
    if(password&&!busy)onSubmit({password})
  }
  return <form className="stack" onSubmit={submit}>
    <label>重新輸入登入密碼<input name="password" type="password" autoComplete="current-password" required disabled={busy}/></label>
    <small className="muted">僅用於這一次團隊切換，不會儲存密碼。</small>
    <button type="submit" className="btn btn-primary" disabled={busy}>確認切換</button>
    <button type="button" className="btn btn-ghost" disabled={busy} onClick={onCancel}>取消</button>
  </form>
}
