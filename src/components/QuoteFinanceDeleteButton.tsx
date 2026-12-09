import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { isBossLike } from '@/domain/roleGroups'
import { useUser } from '@/hooks/useUser'
import { isFormalMode } from '@/lib/dataMode'
import { requireUuid } from '@/lib/ids'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { supabase } from '@/lib/supabase'
import { toUserMessage } from '@/lib/errors'

type Kind = 'quote' | 'version' | 'document' | 'milestone'
const labels: Record<Kind,string> = {quote:'報價單',version:'歷史版本',document:'請款單',milestone:'請款節點'}

export function QuoteFinanceDeleteButton({kind,recordId,disabled=false,onDeleted}: {kind:Kind;recordId:string;disabled?:boolean;onDeleted?:()=>void}) {
 const {user}=useUser()
 const qc=useQueryClient()
 const lock=useRef(false)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 if (!isFormalMode() || !isBossLike(user)) return null
 async function remove() {
  if (!supabase || disabled || lock.current) return
  const sb=supabase
  lock.current=true
  setBusy(true)
  setError('')
  try {
   await runOnlineOperation(async assertConnected=>{
    const id=requireUuid(recordId,labels[kind])
    const billing=kind==='document'||kind==='milestone'
    const args=billing?{p_kind:kind,p_id:id}:{p_id:id}
    const prefix=billing?'billing':kind==='version'?'quote_version':'quote'
    assertConnected()
    const result=await sb.rpc('get_'+prefix+'_delete_preview',args)
    if(result.error) throw new Error(toUserMessage(result.error,'無法確認刪除範圍'))
    const p=result.data as Record<string,unknown>|null
    if(!p||p.id!==id||typeof p.description!=='string'||typeof p.revision!=='string'||!/^[a-f0-9]{32}$/.test(p.revision)) throw new Error('刪除範圍未確認')
    function count(k:string) {const v=p?.[k];if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0)throw new Error('刪除數量未確認');return v}
    function ids(k:string) {const v=p?.[k];if(!Array.isArray(v)||!v.every(x=>typeof x==='string'&&requireUuid(x,'關聯紀錄')===x))throw new Error('刪除關聯未確認');return v.length}
    let impact=''
    if(billing) {
     if(p.kind!==kind)throw new Error('請款類型未確認')
     impact='\n請款單 '+ids('documentIds')+' 張、收款分配 '+count('allocationCount')+' 筆、預收抵充 '+count('applicationCount')+' 筆、折讓 '+count('creditCount')+' 筆。保留原始收款，解除抵充並恢復餘額。'
    } else if(kind==='quote') {
     impact='\n歷史版本 '+count('versionCount')+' 筆、請款 '+ids('billIds')+' 張、節點 '+ids('milestoneIds')+' 筆、付款 '+ids('paymentIds')+' 筆、預收 '+ids('advanceIds')+' 筆、變更單 '+ids('changeIds')+' 筆及專屬帳務將刪除。現場收款 '+ids('receiptIds')+' 筆保留並解除報價關聯；工地保留。'
    } else impact='\n版本 v'+count('version')+'；目前報價及其他版本保留。'
    assertConnected()
    if(!window.confirm('永久刪除'+labels[kind]+'「'+p.description+'」？'+impact+'\n此操作無法復原，不會執行實際退款。'))return
    assertConnected()
    const deleted=await sb.rpc('delete_'+prefix+'_confirmed',{...args,p_preview:p})
    if(deleted.error)throw new Error(toUserMessage(deleted.error,'無法永久刪除'))
    if(!deleted.data||deleted.data.id!==id)throw new Error('刪除結果未確認，請重新整理')
    await qc.invalidateQueries()
    onDeleted?.()
   })
  } catch(e) {setError(toUserMessage(e,'刪除未確認，請重新整理'))}
  finally {lock.current=false;setBusy(false)}
 }
 return <div className="stack"><button type="button" className="btn btn-danger" disabled={disabled||busy} onClick={()=>void remove()}>{busy?'處理中…':'永久刪除'+labels[kind]}</button>{error?<p role="alert" style={{color:'var(--danger)',margin:0}}>{error}</p>:null}</div>
}
