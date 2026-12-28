import { Link } from 'react-router-dom'
import { useVerifiedLiffEpoch } from '@/components/CandidateLiffGate'
import { LiffFrame } from '@/components/LiffFrame'
import { WorkIcon } from '@/components/WorkIcon'
import { liffMenuItems } from '@/domain/liffMenu'
import { PhotosPage } from '@/pages/PhotosPage'
import { TodosPage } from '@/pages/TodosPage'
import { useUser } from '@/hooks/useUser'
import { formatTaipei } from '@/lib/time'

/** Landing when LIFF Endpoint opens /liff. Existing authorized routes only. */
export function LiffHubPage() {
  const { user } = useUser()
  const epoch=useVerifiedLiffEpoch()
  return (
    <LiffFrame title="LINE 工作選單" liffEntry="hub">
      <section className="liff-hub-hero">
        <h1>工程管家</h1><strong>LINE 工作選單</strong><p>{formatTaipei(new Date(), 'M 月 d 日 EEEE')}</p>
      </section>
      <nav className="liff-action-grid" aria-label="LINE 工作選單">
        {liffMenuItems(user).map(item=><Link className={`liff-action-card liff-action-${item.icon}`} key={item.path} to={epoch&&item.path.startsWith('/liff/')?item.path+'?ws='+epoch:item.path}>
          <WorkIcon name={item.icon} /><strong>{item.label}</strong>
        </Link>)}
      </nav>
    </LiffFrame>
  )
}
export function LiffPhotosPage() {
  return <LiffFrame title="上傳照片" liffEntry="hub" feature="photos"><PhotosPage variant="liff" /></LiffFrame>
}
export function LiffTodosPage() {
  return <LiffFrame title="待辦事項" liffEntry="hub" feature="todos"><TodosPage variant="liff" /></LiffFrame>
}
