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

/** Wrap the actual pages, before their data hooks or GPS access are mounted. */
export function CandidateLiffGate({children}:{children:ReactNode}){
 const location=useLocation()
 const {user}=useUser()
 if(!isCanonicalWorkspaceCandidate())return children
 if(!user?.id||!user.organizationId)return null
 return <ConfirmGate key={location.key+':'+user.id+':'+user.organizationId}
  profileId={user.id} organizationId={user.organizationId} search={currentLiffApplicationSearch(location.search)}>{children}</ConfirmGate>
}
