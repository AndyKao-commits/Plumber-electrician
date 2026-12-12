import { Link } from 'react-router-dom'
import { LiffFrame } from '@/components/LiffFrame'
import { PhotosPage } from '@/pages/PhotosPage'
import { TodosPage } from '@/pages/TodosPage'

/** Landing when LIFF Endpoint opens `/liff` without a subpath. */
export function LiffHubPage() {
  return (
    <LiffFrame title="現場操作" showClose liffEntry="hub">
      <section className="panel stack">
        <p className="muted" style={{ margin: 0 }}>
          請選擇要做的事：
        </p>
        <Link className="btn btn-primary" to="/liff/attendance" style={{ textAlign: 'center' }}>
          出勤打卡
        </Link>
        <Link className="btn btn-steel" to="/liff/location" style={{ textAlign: 'center' }}>
          紀錄地點
        </Link>
        <Link className="btn btn-steel" to="/liff/expense" style={{ textAlign: 'center' }}>
          記帳
        </Link>
        <Link className="btn btn-steel" to="/liff/photos" style={{ textAlign: 'center' }}>上傳照片</Link>
        <Link className="btn btn-steel" to="/liff/todos" style={{ textAlign: 'center' }}>待辦事項</Link>
      </section>
    </LiffFrame>
  )
}

export function LiffPhotosPage() {
  return <LiffFrame title="施工照片" liffEntry="hub"><PhotosPage /></LiffFrame>
}

export function LiffTodosPage() {
  return <LiffFrame title="待辦事項" liffEntry="hub"><TodosPage /></LiffFrame>
}
