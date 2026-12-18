import { WorkIcon } from '@/components/WorkIcon'
import { useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { isBossLike } from '@/domain/roleGroups'
import { toUserMessage } from '@/lib/errors'
import { selectOpenSites } from '@/domain/siteStatus'
import { useAttendance } from '@/hooks/useAttendance'
import { usePhotos } from '@/hooks/usePhotos'
import { useReports } from '@/hooks/useReports'
import { useSites } from '@/hooks/useSites'
import { useUser } from '@/hooks/useUser'

export function ReportsPage() {
  const [params] = useSearchParams()
  const { user, isFormalMode } = useUser()
  const { sites } = useSites()
  const openSites = useMemo(() => selectOpenSites(sites), [sites])
  const { openShift } = useAttendance(user?.id)
  const { photos } = usePhotos()
  const presetSite = params.get('siteId') || openShift?.siteId || ''
  const [siteId, setSiteId] = useState(presetSite)
  const [body, setBody] = useState('')
  const [photoId, setPhotoId] = useState('')
  const { reports, isLoading, error, createReport, isCreating, createError, deleteReport, isDeleting } = useReports(
    siteId || undefined,
  )

  const deleting = useRef(false)
  const [deleteError, setDeleteError] = useState('')
  const [deleted, setDeleted] = useState<{ siteId: string; photoPreserved: boolean; photoCleanupPending: boolean } | null>(null)
  const submitting = useRef(false)

  async function onDelete(reportId: string, siteName?: string | null, withPhoto = false) {
    if (!isBossLike(user) || deleting.current || submitting.current) return
    deleting.current = true
    setDeleteError('')
    setDeleted(null)
    try {
      const result = await deleteReport({
        reportId,
        withPhoto,
        confirm: hasPhoto => window.confirm(
          `確定永久刪除「${siteName || '工地'}」的這筆施工回報？` +
          (withPhoto ? '\n同時永久刪除這筆回報的專屬施工照片；共用或不符合條件的照片會拒絕整筆操作。' : hasPhoto ? '\n附加照片會保留在工地照片。' : '') +
          '\n此操作無法復原。',
        ),
      })
      if (result) setDeleted({ siteId: result.siteId, photoPreserved: result.photoPreserved, photoCleanupPending: result.photoCleanupPending })
    } catch (e) {
      setDeleteError(toUserMessage(e, '施工回報刪除未確認，請重新整理後核對'))
    } finally {
      deleting.current = false
    }
  }
  const pendingPhotos = useMemo(
    () => photos.filter((p) => p.status === 'pending' && (!p.siteId || p.siteId === siteId)),
    [photos, siteId],
  )

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (!siteId || submitting.current || deleting.current) return
    submitting.current = true
    try {
      await createReport({
        siteId,
        body,
        photoUploadId: photoId || null,
      })
      setBody('')
      setPhotoId('')
    } catch {
      // Mutation error is shown below; keep form values on failure.
    } finally {
      submitting.current = false
    }
  }

  if (!isFormalMode) {
    return (
      <div className="stack fade-up workspace-detail">
        <section className="panel stack">
          <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="document" /></span><span>施工回報</span></strong>
          <p className="muted" style={{ margin: 0 }}>本機示範模式請切換正式模式。</p>
        </section>
      </div>
    )
  }

  return (
    <div className="stack fade-up workspace-detail">
      <section className="panel stack">
        <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="document" /></span><span>施工回報</span></strong>
      </section>

      <section className="panel stack">
        <form className="stack" onSubmit={(e) => void onSubmit(e)}>
          <div className="field">
            <label htmlFor="report-site">工地</label>
            <select
              id="report-site"
              value={siteId}
              onChange={(e) => {
                setSiteId(e.target.value)
                setPhotoId('')
              }}
              disabled={isCreating}
              required
            >
              <option value="">選擇工地…</option>
              {openSites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="report-body">回報內容</label>
            <textarea
              id="report-body"
              rows={4}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="今日進度、異常、需協助事項…"
            />
          </div>
          <div className="field">
            <label htmlFor="report-photo">附上待處理照片（選填）</label>
            <select
              id="report-photo"
              value={photoId}
              disabled={isCreating}
              onChange={(e) => setPhotoId(e.target.value)}
            >
              <option value="">不附照片</option>
              {pendingPhotos.map((photo) => (
                <option key={photo.id} value={photo.id}>
                  {photo.uploaderName || '照片'} ·{' '}
                  {new Date(photo.createdAt).toLocaleString('zh-TW', {
                    timeZone: 'Asia/Taipei',
                  })}
                </option>
              ))}
            </select>
          </div>
          {createError ? (
            <p style={{ color: 'var(--danger)', margin: 0 }}>{createError.message}</p>
          ) : null}
          <button className="btn btn-steel" type="submit" disabled={isCreating || isDeleting || !siteId}>
            {isCreating ? '送出中…' : '送出回報'}
          </button>
        </form>
      </section>

      <section className="stack">
        <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="checklist" /></span><span>最近回報</span></strong>
        {deleteError ? <p role="alert" style={{ color: 'var(--danger)', margin: 0 }}>{deleteError}</p> : null}
        {deleted ? (
          <div role="status" className="panel stack">
            <strong>施工回報已刪除</strong>
            {deleted.photoCleanupPending ? <p role="alert">回報已刪除，照片清除尚未確認；請至工地照片人工核對，不會自動補送。</p> : null}
            {deleted.photoPreserved ? (
              <Link to={`/photos?siteId=${encodeURIComponent(deleted.siteId)}`}>查看工地照片並確認是否需要清除</Link>
            ) : null}
          </div>
        ) : null}
        {isLoading ? <div className="empty">載入中…</div> : null}
        {error ? (
          <div className="empty" style={{ color: 'var(--danger)' }}>
            {error.message}
          </div>
        ) : null}
        {!isLoading && !error && reports.length === 0 ? (
          <div className="empty">尚無回報</div>
        ) : null}
        {reports.map((report) => (
          <div key={report.id} className="site-link stack">
            <div className="row between">
              <strong style={{ margin: 0 }}>{report.siteName || '工地'}</strong>
              <span className="muted" style={{ fontSize: '0.85rem' }}>
                {new Date(report.createdAt).toLocaleString('zh-TW', {
                  timeZone: 'Asia/Taipei',
                })}
              </span>
            </div>
            <p className="muted" style={{ margin: 0 }}>
              {report.authorName || '未知'} ·{' '}
              <Link to={`/sites/${report.siteId}`}>看工地</Link>
            </p>
            {report.body ? <p style={{ margin: 0 }}>{report.body}</p> : null}
            {isBossLike(user) ? (
              <div className="stack">
                <button type="button" className="btn btn-danger" disabled={isDeleting || isCreating}
                  onClick={() => void onDelete(report.id, report.siteName)}>
                  {isDeleting ? '處理中…' : '刪除回報'}
                </button>
                {report.photoUploadId ? (
                  <button type="button" className="btn btn-danger" disabled={isDeleting || isCreating}
                    onClick={() => void onDelete(report.id, report.siteName, true)}>
                    刪除回報及專屬照片
                  </button>
                ) : null}
              </div>
            ) : null}
            {report.photoPreviewUrl ? (
              <img
                src={report.photoPreviewUrl}
                alt="回報照片"
                style={{
                  width: '100%',
                  maxHeight: 200,
                  objectFit: 'cover',
                  borderRadius: 8,
                }}
              />
            ) : null}
          </div>
        ))}
      </section>
    </div>
  )
}
