export const TEAM_STORAGE_QUOTA_BYTES = 2_000_000_000
export const PERSONAL_COVER_MAX_BYTES = 200_000
export const PERSONAL_COVER_BUCKET = 'personal-workspace-covers'
export interface TeamStorageUsage {
  organizationId: string
  usedBytes: number
  quotaBytes: number
  objectCount: number
  unknownSizeCount: number
  reservedBytes: number
  reservationCount: number
  unresolvedUploadCount: number
  pendingDeleteCount: number
}
function nonnegativeInteger(raw: unknown): number {
  if (typeof raw !== 'number' && (typeof raw !== 'string' || !/^\d+$/.test(raw))) throw new Error('儲存用量資料異常')
  const n=Number(raw)
  if (!Number.isSafeInteger(n) || n<0) throw new Error('儲存用量資料異常')
  return n
}
export function parseTeamStorageUsage(raw: unknown, orgId: string): TeamStorageUsage {
  if (!raw || typeof raw !== 'object') throw new Error('無法確認儲存空間')
  const row=raw as Record<string,unknown>
  if (row.organization_id!==orgId) throw new Error('團隊身分已變更，請重新讀取')
  const usedBytes=nonnegativeInteger(row.used_bytes), quotaBytes=nonnegativeInteger(row.quota_bytes)
  const objectCount=nonnegativeInteger(row.object_count), unknownSizeCount=nonnegativeInteger(row.unknown_size_count)
  if (quotaBytes!==TEAM_STORAGE_QUOTA_BYTES || unknownSizeCount>objectCount || (!objectCount && usedBytes)) throw new Error('儲存用量資料異常')
  const optional=(key:string)=>row[key]===undefined?0:nonnegativeInteger(row[key])
  const reservedBytes=optional('reserved_bytes'), reservationCount=optional('reservation_count')
  const unresolvedUploadCount=optional('unresolved_upload_count'), pendingDeleteCount=optional('pending_delete_count')
  if (reservedBytes<reservationCount || Boolean(reservedBytes)!==Boolean(reservationCount) || unresolvedUploadCount>reservationCount || pendingDeleteCount>objectCount || !Number.isSafeInteger(usedBytes+reservedBytes)) throw new Error('儲存用量資料異常')
  return {organizationId:orgId,usedBytes,quotaBytes,objectCount,unknownSizeCount,reservedBytes,reservationCount,unresolvedUploadCount,pendingDeleteCount}
}
export function formatStorageBytes(bytes: number): string {
  if (bytes>=1_000_000_000) return (bytes/1_000_000_000).toFixed(2)+' GB'
  if (bytes>=1_000_000) return (bytes/1_000_000).toFixed(2)+' MB'
  if (bytes>=1000) return (bytes/1000).toFixed(1)+' KB'
  return bytes+' B'
}
export function storageUsageState(usage: TeamStorageUsage) {
  const occupiedBytes=usage.usedBytes+usage.reservedBytes
  const percentage=occupiedBytes/usage.quotaBytes*100
  return {occupiedBytes,percentage,barPercentage:Math.min(100,percentage),overQuota:occupiedBytes>=usage.quotaBytes,criticalQuota:occupiedBytes>=usage.quotaBytes*.9,nearQuota:occupiedBytes>=usage.quotaBytes*.8,complete:usage.unknownSizeCount===0}
}
export function personalCoverPath(userId: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) throw new Error('無法確認背景帳號')
  return userId+'/cover.jpg'
}
export function coverBlob(dataUrl: string): Blob {
  const prefix='data:image/jpeg;base64,'
  if (!dataUrl.startsWith(prefix)) throw new Error('背景圖片必須是 JPEG')
  const encoded=dataUrl.slice(prefix.length)
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length>Math.ceil(PERSONAL_COVER_MAX_BYTES/3)*4) throw new Error('背景圖片超過 200 KB 或格式異常')
  const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
  if (bytes.length>PERSONAL_COVER_MAX_BYTES || bytes.length<4 || bytes[0]!==255 || bytes[1]!==216 || bytes[bytes.length-2]!==255 || bytes[bytes.length-1]!==217) throw new Error('背景圖片超過 200 KB 或格式異常')
  return new Blob([bytes],{type:'image/jpeg'})
}
