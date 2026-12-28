import { currentLiffApplicationSearch } from '@/lib/liffApp'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useUser } from '@/hooks/useUser'
import { isCanonicalWorkspaceCandidate } from '@/lib/supabaseConfig'
import { candidateLiffEpoch, confirmCandidateLiffScope, type LiffScope } from '@/lib/candidateLiffScope'

const verifiedEpochContext=createContext<string|null>(null)
export function useVerifiedLiffEpoch(){return useContext(verifiedEpochContext)}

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
    if(valid)setMessage('無法開啟此操作。請回 LINE 從圖文選單重新開啟，並確認頁首顯示的是你要操作的團隊。')
   }
  }
  void check()
  return ()=>{valid=false;window.removeEventListener('offline',offline)}
 },[profileId,organizationId,search,attempt])
 if(scope)return <verifiedEpochContext.Provider value={scope.epoch}>{children}</verifiedEpochContext.Provider>
 return <main className="liff-shell liff-refined"><section className="panel stack" style={{margin:16}}>
  {message?<><p role="alert">{message}</p>
    <button type="button" className="btn btn-primary btn-block" onClick={()=>retry(n=>n+1)}>重新讀取</button>
    <Link to="/" className="btn btn-ghost btn-block">查看網站目前團隊</Link></>:<p role="status">載入中…</p>}
 </section></main>
}

/** Wrap the actual pages, before their data hooks or GPS access are mounted. */
export function CandidateLiffGate({children}:{children:ReactNode}){
 const location=useLocation()
 const {user}=useUser()
 if(!isCanonicalWorkspaceCandidate())return children
 if(!user?.id||!user.organizationId)return null
 return <AutomaticGate key={location.key+':'+user.id+':'+user.organizationId}
  profileId={user.id} organizationId={user.organizationId} search={currentLiffApplicationSearch(location.search)}>{children}</AutomaticGate>
}
