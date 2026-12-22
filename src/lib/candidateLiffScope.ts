// The URL epoch is not a credential. Auth + current immutable team session
// independently determine whether the selected chat context may be opened.
import { sb } from './repositories/client'
import { isCanonicalWorkspaceCandidate } from './supabaseConfig'
import { runOnlineOperation } from './onlineOperation'

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export type LiffScope={profileId:string;organizationId:string;teamName:string;epoch:string}
export function candidateLiffEpoch(search:string):string|null {
 const p=new URLSearchParams(search)
 if(!search)return null
 if([...p.keys()].length!==1||!p.has('ws')||!uuid.test(p.get('ws')??''))throw Error('此操作連結已失效')
 return p.get('ws')!.toLowerCase()
}

export function confirmCandidateLiffScope(profileId:string,organizationId:string,epoch:string|null):Promise<LiffScope>{
 if(!isCanonicalWorkspaceCandidate())throw Error('候選功能未啟用')
 return runOnlineOperation(async check=>{
  const {data,error}=await sb().rpc('candidate_liff_scope',{p_epoch:epoch})
  check()
  if(error||!data||data.profile_id!==profileId||data.organization_id!==organizationId||
   typeof data.team_name!=='string'||!data.team_name.trim()||typeof data.epoch!=='string'||!uuid.test(data.epoch)||
   (epoch!==null&&data.epoch!==epoch))throw Error('無法確認 LINE 與網站為同一團隊')
  return {profileId:data.profile_id,organizationId:data.organization_id,teamName:data.team_name,epoch:data.epoch}
 })
}
