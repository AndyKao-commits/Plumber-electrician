import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { candidateLineBindingStatus,confirmCandidateLineBinding,startCandidateLineBinding,unlinkCandidateLineBinding } from '@/lib/candidateLineBinding'
import { WorkIcon } from './WorkIcon'

/** Candidate only. Secrets exist in component memory, never local storage. */
export function CandidateLineBindingPanel({profileId}:{profileId:string}){
 const status=useQuery({queryKey:['candidate-line-binding',profileId],queryFn:candidateLineBindingStatus,retry:false})
 const [challenge,setChallenge]=useState<{code:string;expiresAt:string}|null>(null)
 const [confirmation,setConfirmation]=useState('')
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 async function operate(action:()=>Promise<void>){
  setBusy(true);setError('')
  try{await action();await status.refetch()}
  catch(e){setError(e instanceof Error?e.message:'LINE 操作未確認')}
  finally{setBusy(false)}
 }
 return <section className="panel stack" id="candidate-line-binding">
  <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="chat"/></span>LINE 帳號</strong>
  <p className="muted">一人只需綁定一次，所有工作團隊共用此身分；請在 LINE 內選擇操作團隊。</p>
  {status.isError||status.data===undefined?<div className="stack">
   <p>{status.isLoading?'確認中…':'無法確認綁定狀態'}</p>
   <button className="btn btn-ghost" type="button" disabled={busy||status.isFetching} onClick={()=>void status.refetch()}>重新整理</button>
  </div>:status.data?<div className="stack">
   <div className="refined-line-status"><WorkIcon name="check"/> 已綁定 LINE</div>
   <button className="btn refined-danger-outline" id="candidate-line-unlink" type="button" disabled={busy||status.isFetching} onClick={()=>void operate(async()=>{
    setChallenge(null);setConfirmation('')
    await unlinkCandidateLineBinding()
   })}>解除所有團隊的 LINE 綁定</button>
  </div>:<div className="stack">
   <button className="btn btn-primary" id="candidate-line-start" type="button" disabled={busy||status.isFetching} onClick={()=>void operate(async()=>{
    setChallenge(null);setConfirmation('')
    setChallenge(await startCandidateLineBinding())
   })}>產生綁定碼</button>
   {challenge?<div className="stack">
    <p>請私訊工程管家官方帳號以下文字，勿轉傳。</p>
    <strong className="site-link" id="candidate-line-challenge" style={{overflowWrap:'anywhere'}}>綁定 {challenge.code}</strong>
    <p className="muted">有效至 {new Date(challenge.expiresAt).toLocaleTimeString('zh-TW',{timeZone:'Asia/Taipei'})}（台北時間）</p>
    <form className="stack" onSubmit={e=>{e.preventDefault();void operate(async()=>{
     const value=confirmation;setConfirmation('')
     await confirmCandidateLineBinding(value)
     setChallenge(null)
    })}}>
     <label htmlFor="candidate-line-confirmation">貼上 LINE 回覆的確認碼</label>
     <input id="candidate-line-confirmation" autoComplete="off" value={confirmation} onChange={e=>setConfirmation(e.target.value)} disabled={busy} required/>
     <button className="btn btn-primary" type="submit" disabled={busy||status.isFetching}>確認綁定</button>
    </form>
   </div>:null}
  </div>}
  {error?<p role="alert" style={{color:'var(--danger)'}}>{error}</p>:null}
 </section>
}
