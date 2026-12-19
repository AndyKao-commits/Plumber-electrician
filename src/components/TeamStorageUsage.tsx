import { formatStorageBytes, storageUsageState } from '@/domain/workspaceStorage'
import type { AppUser } from '@/domain/types'
import { useTeamStorageUsage } from '@/hooks/useWorkspaceStorage'
import { WorkIcon } from '@/components/WorkIcon'

export function TeamStorageUsage({user,formal}:{user:AppUser|null;formal:boolean}) {
  const query=useTeamStorageUsage(user,formal)
  const data=query.data
  const usage=data?storageUsageState(data):null
  return <section className="panel refined-team-metric team-storage-usage">
    <span><WorkIcon name="cloud" /> 團隊儲存空間</span>
    {!formal?<><strong>—</strong><small className="muted">正式連線後顯示真實用量</small></>:query.isLoading?<p role="status" className="muted">讀取用量中…</p>:query.error||!data||!usage?<><strong>—</strong><small role="alert">無法確認儲存用量</small><button type="button" className="btn btn-ghost" onClick={()=>void query.refetch()}>重新讀取</button></>:<>
      <strong>{usage.complete?'':'至少 '}{formatStorageBytes(data.usedBytes)} <small>/ 2 GB</small></strong>
      <div className={'refined-storage-track'+(usage.nearQuota?' storage-warning':'')} role="meter" aria-label="已確認的團隊儲存用量" aria-valuemin={0} aria-valuemax={100} aria-valuenow={usage.barPercentage}><span style={{width:usage.barPercentage+'%'}} /></div>
      <small className="muted">{usage.complete?'':'至少 '}{usage.percentage<1&&usage.percentage>0?'< 1':Math.floor(usage.percentage)}% · {data.objectCount} 個檔案</small>
      {!usage.complete&&<small role="alert">{data.unknownSizeCount} 個檔案大小尚未確認</small>}
      {usage.overQuota?<small className="operation-feedback is-error" role="alert">已達容量上限，請清理不需保留的照片。</small>:usage.nearQuota?<small className="muted">容量即將用完，請整理照片。</small>:null}
      <small className="muted">施工照片與憑證；不含個人背景</small>
      <button type="button" className="btn btn-ghost" disabled={query.isFetching} onClick={()=>void query.refetch()}><WorkIcon name="restore" /> {query.isFetching?'更新中…':'更新用量'}</button>
    </>}
  </section>
}
