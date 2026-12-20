import type { SupabaseClient } from '@supabase/supabase-js'

// The private namespace is deliberately unambiguous; never try the legacy
// provider when R2 authorization or availability checks fail.
export function isR2Path(path: string): boolean {
  return path.split('/')[2] === 'r2'
}
export function usesR2Provider(path:string):boolean {
  return isR2Path(path)||import.meta.env.VITE_R2_MEDIA_WRITE_ENABLED==='true'
}
export async function currentMediaMode(client:SupabaseClient):Promise<'legacy'|'frozen'|'migrating'|'r2'> {
  if(import.meta.env.VITE_R2_MEDIA_WRITE_ENABLED!=='true')return 'legacy'
  const {data,error}=await client.rpc('r2_media_mode')
  if(error||!['legacy','frozen','migrating','r2'].includes(data))throw new Error('無法確認照片儲存狀態')
  return data
}
export async function useR2Write(client:SupabaseClient) {
  const mode=await currentMediaMode(client)
  if(mode==='frozen'||mode==='migrating')throw new Error('照片儲存切換中，請稍後再操作')
  return mode==='r2'
}
export async function signSiteMedia(client: SupabaseClient, paths: string[], seconds = 3600) {
  const signed = new Map<string, string>()
  const unique = [...new Set(paths)]
  if(!unique.length)return signed
  const mode=await currentMediaMode(client)
  const routed=(path:string)=>isR2Path(path)||mode==='migrating'||mode==='r2'
  const legacy = unique.filter(path => !routed(path))
  const r2 = unique.filter(routed)
  if (legacy.length) {
    const {data} = await client.storage.from('site-photos').createSignedUrls(legacy, seconds)
    for (const row of data ?? []) if (row.path && row.signedUrl) signed.set(row.path,row.signedUrl)
  }
  for (let i=0;i<r2.length;i+=25) {
    const batch=r2.slice(i,i+25)
    const {data,error}=await client.functions.invoke('r2-media-read',{body:{paths:batch}})
    if (error || !Array.isArray(data?.files)) continue
    for (const row of data.files) if (batch.includes(row.path) && typeof row.signedUrl==='string') signed.set(row.path,row.signedUrl)
  }
  return signed
}
export async function downloadSiteMedia(client: SupabaseClient,path:string) {
  const mode=await currentMediaMode(client)
  if (!isR2Path(path)&&mode!=='migrating'&&mode!=='r2') return client.storage.from('site-photos').download(path)
  return client.functions.invoke<Blob>('r2-media-read',{body:{paths:[path],action:'download'}})
}
export async function uploadWebMedia(client: SupabaseClient,file:File,purpose:'site_photo'|'receipt',siteId:string|null,photoType:string) {
  const {data,error}=await client.functions.invoke('r2-media-upload',{
    body:file,headers:{'Content-Type':file.type||'image/jpeg','x-media-purpose':purpose,'x-media-site':siteId||'','x-media-photo-type':photoType},
  })
  if(error||!data?.photo?.id||!isR2Path(data.photo.storage_path||''))throw new Error('檔案上傳未確認，請人工確認後再操作')
  return data.photo
}

export async function removeSiteMedia(client:SupabaseClient,paths:string[],assertConnected?:()=>void) {
  const unique=[...new Set(paths)]
  const mode=await currentMediaMode(client)
  if(mode==='frozen'||mode==='migrating')throw new Error('照片儲存切換中')
  const routed=(path:string)=>isR2Path(path)||mode==='r2'
  const legacy=unique.filter(path=>!routed(path))
  for(const path of unique.filter(routed)){
    assertConnected?.()
    const {data,error}=await client.functions.invoke('r2-media-delete',{body:{path}})
    if(error||data?.deleted!==true||data.path!==path)throw new Error('R2 附件刪除未確認')
  }
  if(legacy.length){
    assertConnected?.()
    const {error}=await client.storage.from('site-photos').remove(legacy)
    if(error)throw error
  }
}
