import { supabase } from '@/lib/supabase'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { AppError, toUserMessage } from '@/lib/errors'
import { isBrowserOnline } from '@/lib/connectivity'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { coverBlob, parseTeamStorageUsage, personalCoverPath, PERSONAL_COVER_BUCKET, PERSONAL_COVER_MAX_BYTES } from '@/domain/workspaceStorage'
import type { AppUser } from '@/domain/types'

async function verifyIdentity(userId: string, organizationId?: string) {
  if (!supabase || !isBrowserOnline()) throw new AppError('請確認網路連線後再操作')
  const me=await supabaseRepos.getCurrentUser()
  if (!me || me.id!==userId || (organizationId && me.organizationId!==organizationId)) throw new AppError('帳號或團隊身分已變更，請重新登入')
  return supabase
}
export async function getTeamStorageUsage(user: AppUser) {
  const client=await verifyIdentity(user.id,user.organizationId)
  const {data,error}=await client.rpc('current_team_storage_usage')
  if(error) throw new AppError(toUserMessage(error,'無法讀取儲存用量'))
  return parseTeamStorageUsage(data,user.organizationId)
}
export async function readPersonalCover(userId: string): Promise<string|null> {
  const client=await verifyIdentity(userId)
  const {data:accountId,error:accountError}=await client.rpc('workspace_account_id')
  if(accountError || typeof accountId!=='string') throw new AppError('無法確認個人背景帳號')
  const path=personalCoverPath(accountId)
  const bucket=client.storage.from(PERSONAL_COVER_BUCKET)
  // Listing distinguishes absence of our single object from a service error.
  const {data:files,error:listError}=await bucket.list(accountId,{limit:2,search:'cover.jpg'})
  if(listError) throw new AppError(toUserMessage(listError,'無法讀取背景圖片'))
  if(!files?.some(file=>file.name==='cover.jpg')) return null
  const {data,error}=await bucket.download(path,{}, {cache:'no-store'})
  if(error || !data) throw new AppError(toUserMessage(error,'無法讀取背景圖片'))
  if(data.size>PERSONAL_COVER_MAX_BYTES) throw new AppError('背景圖片大小異常')
  const bytes=new Uint8Array(await data.arrayBuffer())
  let binary=''
  for (let i=0;i<bytes.length;i+=4096) binary+=String.fromCharCode(...bytes.subarray(i,i+4096))
  const result='data:image/jpeg;base64,'+btoa(binary)
  coverBlob(result)
  return result
}
export async function savePersonalCover(userId: string, dataUrl: string|null) {
  const blob=dataUrl===null?null:coverBlob(dataUrl)
  return runOnlineOperation(async assertConnected=>{
    const client=await verifyIdentity(userId)
    const {data:accountId,error:accountError}=await client.rpc('workspace_account_id')
    if(accountError || typeof accountId!=='string') throw new AppError('無法確認個人背景帳號')
    const path=personalCoverPath(accountId)
    assertConnected()
    const bucket=client.storage.from(PERSONAL_COVER_BUCKET)
    const {error}=blob?await bucket.upload(path,blob,{contentType:'image/jpeg',upsert:true,cacheControl:'0'}):await bucket.remove([path])
    if(error) throw new AppError(toUserMessage(error,'無法儲存背景圖片'))
    // Never replay after a connection interruption. User can reload to reconcile.
    assertConnected()
    return dataUrl
  })
}
