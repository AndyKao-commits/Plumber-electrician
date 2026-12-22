// Only the disposable candidate uses these account-scoped RPCs. No raw
// LINE identifier, legacy OAuth callback, or production Edge invocation.
import { sb } from './repositories/client'
import { isCanonicalWorkspaceCandidate } from './supabaseConfig'
import { runOnlineOperation } from './onlineOperation'

const codePattern=/^[0-9a-f]{32}$/
function client(){
 if(!isCanonicalWorkspaceCandidate())throw Error('LINE 候選功能未啟用')
 return sb()
}
export async function candidateLineBindingStatus():Promise<boolean>{
 const {data,error}=await client().rpc('candidate_line_binding_status')
 if(error||typeof data?.bound!=='boolean')throw Error('無法確認 LINE 綁定狀態')
 return data.bound
}
export async function startCandidateLineBinding(){
 return runOnlineOperation(async check=>{
  const {data,error}=await client().rpc('candidate_line_binding_start')
  check()
  if(error||typeof data?.code!=='string'||!codePattern.test(data.code)||typeof data.expires_at!=='string'||
   !Number.isFinite(Date.parse(data.expires_at)))throw Error('無法產生 LINE 綁定碼；請確認尚未綁定')
  return {code:data.code,expiresAt:data.expires_at as string}
 })
}
export async function confirmCandidateLineBinding(input:string){
 const confirmation=input.trim().toLowerCase()
 if(!codePattern.test(confirmation))throw Error('請貼上 LINE 回覆的完整確認碼')
 return runOnlineOperation(async check=>{
  const {data,error}=await client().rpc('candidate_line_binding_confirm',{p_confirmation:confirmation})
  check()
  if(error||data!==true)throw Error('無法完成綁定，請確認此分頁、確認碼及有效期限')
 })
}
export async function unlinkCandidateLineBinding(){
 return runOnlineOperation(async check=>{
  const {data,error}=await client().rpc('candidate_line_binding_unlink')
  check()
  if(error||data!==true)throw Error('無法解除 LINE 綁定')
 })
}
