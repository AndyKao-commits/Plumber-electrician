import { currentLiffApplicationSearch } from '@/lib/liffApp'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useUser } from '@/hooks/useUser'
import { isCanonicalWorkspaceCandidate } from '@/lib/supabaseConfig'
import { candidateLiffEpoch, confirmCandidateLiffScope, type LiffScope } from '@/lib/candidateLiffScope'

const verifiedEpochContext=createContext<string|null>(null)
export function useVerifiedLiffEpoch(){return useContext(verifiedEpochContext)}

function ConfirmGate({profileId,organizationId,search,children}:{
 profileId:string;organizationId:string;search:string;children:ReactNode
}){
 const [scope,setScope]=useState<LiffScope|null>(null)
 const [confirmed,setConfirmed]=useState(false)
 const [busy,setBusy]=useState(false)
 const [message,setMessage]=useState('')
 const generation=useRef(0)
 useEffect(()=>{
  const invalidate=()=>{
   generation.current++
   setConfirmed(false);setScope(null);setBusy(false)
   setMessage('網路中斷，請重新確認團隊。')
  }
  window.addEventListener('offline',invalidate)
  return ()=>{generation.current++;window.removeEventListener('offline',invalidate)}
 },[])
 async function verify(){
  if(busy)return
  const attempt=++generation.current
  setBusy(true);setMessage('')
  try{
   const epoch=candidateLiffEpoch(search)
   const next=await confirmCandidateLiffScope(profileId,organizationId,scope?.epoch??epoch)
   if(attempt!==generation.current)return
   if(scope){
    if(next.teamName!==scope.teamName)throw Error('團隊資料已變更')
    setConfirmed(true)
   }else setScope(next)
  }catch{
   if(attempt!==generation.current)return
   setScope(null);setConfirmed(false)
   setMessage('無法確認目前團隊，請回 LINE 選擇團隊並重新開啟；也可回網站切換至相同團隊。')
  }finally{if(attempt===generation.current)setBusy(false)}
 }
 if(confirmed&&scope)return <verifiedEpochContext.Provider value={scope.epoch}>{children}</verifiedEpochContext.Provider>
 return <main className="liff-shell liff-refined"><section id="candidate-liff-gate" className="panel stack" style={{margin:16}}>
  <h1>確認 LINE 工作團隊</h1>
  <p>網站與聊天室必須使用同一個團隊，確認後才會開啟工作頁面。</p>
  {scope&&<strong id="candidate-liff-team">{scope.teamName}</strong>}
  {message&&<p role="alert">{message}</p>}
  <button id="candidate-liff-confirm" type="button" className="btn btn-primary btn-block" disabled={busy} onClick={()=>void verify()}>
   {busy?'確認中…':scope?'確認並進入':'確認目前團隊'}
  </button>
  <Link to="/" className="btn btn-ghost btn-block">返回網站／切換團隊</Link>
 </section></main>
}

function AutomaticGate({profileId,organizationId,search,children}:{
 profileId:string;organizationId:string;search:string;children:ReactNode
}){
 const [scope,setScope]=useState<LiffScope|null>(null)
 const [message,setMessage]=useState('')
 const [attempt,retry]=useState(0)
 useEffect(()=>{
  let valid=true
  const offline=()=>{
   valid=false
   setScope(null)
   setMessage('網路中斷，請重新讀取。')
  }
  window.addEventListener('offline',offline)
  setScope(null)
  setMessage('')
  async function check(){
   try{
    const next=await confirmCandidateLiffScope(profileId,organizationId,candidateLiffEpoch(search))
    if(valid)setScope(next)
   }catch{
    if(valid)setMessage('無法確認目前團隊。請從 LINE 重新開啟，或確認網站使用的團隊。')
   }
  }
  void check()
  return ()=>{valid=false;window.removeEventListener('offline',offline)}
 },[profileId,organizationId,search,attempt])
 if(scope)return <verifiedEpochContext.Provider value={scope.epoch}>{children}</verifiedEpochContext.Provider>
 return <main className="liff-shell liff-refined"><section className="panel stack" style={{margin:16}}>
  {message?<><p role="alert">{message}</p>
    <button type="button" className="btn btn-primary btn-block" onClick={()=>retry(n=>n+1)}>重新讀取</button>
    <Link to="/" className="btn btn-ghost btn-block">返回網站</Link></>:<p role="status">載入中…</p>}
 </section></main>
}

/** Wrap the actual pages, before their data hooks or GPS access are mounted. */
export function CandidateLiffGate({children}:{children:ReactNode}){
 const location=useLocation()
 const {user}=useUser()
 if(!isCanonicalWorkspaceCandidate())return children
 if(!user?.id||!user.organizationId)return null
 const path=location.pathname.replace(/\/$/,'')
 const Gate=path==='/liff/attendance'||path==='/liff/location' ? AutomaticGate : ConfirmGate
 return <Gate key={location.key+':'+user.id+':'+user.organizationId}
  profileId={user.id} organizationId={user.organizationId} search={currentLiffApplicationSearch(location.search)}>{children}</Gate>
}
