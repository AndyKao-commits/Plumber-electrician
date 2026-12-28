import { useEffect, useState, type FormEvent } from 'react'
import type { WorkspaceReauth } from '@/lib/workspaceSession'
import { readCandidateMfa, type CandidateFactor } from '@/lib/candidateMfa'
import { supabase } from '@/lib/supabase'

// Candidate only. The currently authenticated factor catalog is read before
// enabling submit; password/OTP are cleared immediately and never stored.
export function CandidateWorkspaceReauth({busy,onCancel,onSubmit}:{busy:boolean;onCancel:()=>void;onSubmit:(reauth:WorkspaceReauth)=>void}) {
  const [factors,setFactors]=useState<CandidateFactor[]|null>(null)
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    if (!supabase) { setError('無法確認登入驗證狀態'); return }
    readCandidateMfa(supabase.auth).then(({currentLevel,choices})=>{
      if (!active) return
      if ((currentLevel==='aal2')!==Boolean(choices.length)) { setError('請重新登入完成雙重驗證');return }
      setFactors(choices)
    }).catch(()=>{if(active)setError('無法確認雙重驗證狀態，請取消後重新操作')})
    return ()=>{active=false}
  },[])
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(!factors||error||busy)return
    const form=e.currentTarget
    const values=new FormData(form)
    const password=String(values.get('password')??'')
    const factorId=String(values.get('factorId')??'')
    const code=String(values.get('totp')??'')
    form.reset()
    if(!password)return
    if(factors.length){
      if(!factors.some(f=>f.id===factorId)||!/^\d{6}$/.test(code))return
      onSubmit({password,totp:{factorId,code}})
    }else onSubmit({password})
  }
  return <form className="stack" onSubmit={submit}>
    <label>重新輸入登入密碼<input name="password" type="password" autoComplete="current-password" required disabled={busy||!factors}/></label>
    {factors && factors.length>0 && <>
      <label>驗證器<select name="factorId" disabled={busy}>{factors.map(f=><option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
      <label>雙重驗證碼<input name="totp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={busy}/></label>
    </>}
    {error ? <small role="alert">{error}</small> : !factors ? <small>正在確認雙重驗證狀態…</small> : null}
    <small className="muted">切換後會回到首頁。請先儲存目前的操作。</small>
    <button type="submit" className="btn btn-primary" disabled={busy||!factors||!!error}>確認切換</button>
    <button type="button" className="btn btn-ghost" disabled={busy} onClick={onCancel}>取消</button>
  </form>
}
