import { Link, useNavigate, useParams } from 'react-router-dom'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { hasFeature } from '@/domain/featureAccess'
import { isBossLike } from '@/domain/roleGroups'
import { SITE_STATUS_LABELS } from '@/domain/siteStatus'
import type { DefectSeverity } from '@/domain/types'
import {
  EXPENSE_STATUS_LABELS,
  RECEIPT_STATUS_LABELS,
  computeSiteReceiptProgress,
  sumAcceptedContractForSite,
} from '@/domain/fieldFinance'
import { useFieldFinance } from '@/hooks/useFieldFinance'
import { useAttendance } from '@/hooks/useAttendance'
import { useDailyLogs } from '@/hooks/useDailyLogs'
import { useDefects } from '@/hooks/useDefects'
import { usePhotos } from '@/hooks/usePhotos'
import { useReports } from '@/hooks/useReports'
import { useSite, useSites } from '@/hooks/useSites'
import { useUser } from '@/hooks/useUser'
import { useTemporaryLocations } from '@/hooks/useTemporaryLocations'
import { isFormalMode } from '@/lib/dataMode'
import { toUserMessage } from '@/lib/errors'
import { localDb } from '@/lib/localDb'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  downloadBlob,
  generateSitePhotosPdfBlob,
  sitePhotosPdfFilename,
} from '@/lib/sitePhotoExport'
import {
  SITE_REPORT_PHOTO_LIMIT,
  generateSiteReportPdfBlob,
  siteReportPdfFilename,
} from '@/lib/siteReportExport'
import { mapsNavigationUrl } from '@/lib/mapsNav'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { taipeiDateString } from '@/lib/time'
import { SitePurgePanel } from '@/components/SitePurgePanel'
import { WorkIcon, type WorkIconName } from '@/components/WorkIcon'

type SiteTab = 'overview' | 'records' | 'photos' | 'finance' | 'manage'
export function SiteDetailPage() {
  const { siteId } = useParams()
  const navigate = useNavigate()
  const [tab, setTab] = useState<SiteTab>('overview')
  useEffect(() => setTab('overview'), [siteId])
  const { data: site, isLoading, isError, error } = useSite(siteId)
  const {
    updateSiteDetails,
    isUpdatingDetails,
    updateWarranty,
    isUpdatingWarranty,
    updateSiteStatus,
    isUpdatingStatus,
    deleteSite,
    isDeletingSite,
    getSiteDeleteImpact,
  } = useSites()
  const { user, directory } = useUser()
  const {
    temporaryLocations,
    mergeTemporaryLocation,
    isMergingTemporaryLocation,
    mergeTemporaryLocationError,
  } = useTemporaryLocations(user)
  const { expenses, receipts } = useFieldFinance(user?.id)
  const canDeleteSite = hasFeature(user, 'site_delete')
  const canViewQuotes = hasFeature(user, 'quotes')
  const queryClient = useQueryClient()
  const { openShift, assignSite, isAssigningSite } = useAttendance(user?.id)
  const formal = isFormalMode()
  const { photos } = usePhotos(siteId)
  const isBoss = isBossLike(user)
  const addressNavUrl = site?.address ? mapsNavigationUrl(site.address) : null
  const [detailsDraft, setDetailsDraft] = useState<{ name: string; customerName: string; address: string } | null>(null)
  const [detailsError, setDetailsError] = useState('')
  const [detailsSaved, setDetailsSaved] = useState(false)
  useEffect(() => {
    setDetailsDraft(null)
    setDetailsError('')
    setDetailsSaved(false)
  }, [siteId])
  const [memberDraft, setMemberDraft] = useState<string[]>([])
  const { reports } = useReports(siteId)
  const {
    logs,
    saveBody,
    isSaving,
    publish,
    isPublishing,
    publishError,
  } = useDailyLogs(siteId)
  const {
    defects,
    createDefect,
    isCreating: isCreatingDefect,
    createError: defectCreateError,
    advanceDefect,
    isAdvancing,
  } = useDefects(siteId)
  const [defectTitle, setDefectTitle] = useState('')
  const [defectDetail, setDefectDetail] = useState('')
  const [defectSeverity, setDefectSeverity] = useState<DefectSeverity>('normal')
  const [warrantyDraft, setWarrantyDraft] = useState('')
  const [logDrafts, setLogDrafts] = useState<Record<string, string>>({})
  const [exportingReport, setExportingReport] = useState(false)
  const [reportPhotoIds, setReportPhotoIds] = useState<Record<string, boolean>>({})
  const [reportFrom, setReportFrom] = useState('')
  const [reportTo, setReportTo] = useState('')
  const [temporaryLocationToMerge, setTemporaryLocationToMerge] = useState('')

  const quotesQuery = useQuery({
    queryKey: ['quotes', 'site', siteId],
    enabled: Boolean(siteId) && canViewQuotes,
    queryFn: async () => {
      const all = formal
        ? await supabaseRepos.listQuotations()
        : localDb.getQuotations()
      return all.filter((q) => q.projectId === siteId)
    },
  })

  const allSitePhotos = useMemo(
    () =>
      photos
        .filter((p) => p.siteId === siteId && p.status === 'linked' && p.previewUrl)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [photos, siteId],
  )
  const relatedExpenses = useMemo(
    () => expenses.filter((e) => e.siteId === siteId),
    [expenses, siteId],
  )
  const relatedReceipts = useMemo(
    () => receipts.filter((r) => r.siteId === siteId),
    [receipts, siteId],
  )
  const expensePending = relatedExpenses
    .filter((e) => e.status === 'pending_review')
    .reduce((s, e) => s + Number(e.amount || 0), 0)
  const expenseConfirmed = relatedExpenses
    .filter((e) => e.status === 'confirmed')
    .reduce((s, e) => s + Number(e.amount || 0), 0)
  const receiptPending = relatedReceipts
    .filter((r) => r.status === 'pending_confirm')
    .reduce((s, r) => s + Number(r.amount || 0), 0)
  const receiptConfirmed = relatedReceipts
    .filter((r) => r.status === 'confirmed')
    .reduce((s, r) => s + Number(r.amount || 0), 0)
  const siteReceiptProgress = useMemo(() => {
    if (!siteId) return null
    return computeSiteReceiptProgress({
      siteId,
      receipts: relatedReceipts,
      contractAmount: sumAcceptedContractForSite(
        quotesQuery.data ?? [],
        siteId,
      ),
    })
  }, [siteId, relatedReceipts, quotesQuery.data])

  useEffect(() => {
    if (!site) return
    if (!reportFrom) {
      setReportFrom((site.createdAt || '').slice(0, 10) || taipeiDateString())
    }
    if (!reportTo) setReportTo(taipeiDateString())
  }, [site, reportFrom, reportTo])
  const sitePhotos = useMemo(() => allSitePhotos.slice(0, 8), [allSitePhotos])
  const [exportingPdf, setExportingPdf] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [photoSelectReady, setPhotoSelectReady] = useState(false)

  useEffect(() => {
    if (photoSelectReady || allSitePhotos.length === 0) return
    const next: Record<string, boolean> = {}
    for (const p of allSitePhotos.slice(0, SITE_REPORT_PHOTO_LIMIT)) {
      next[p.id] = true
    }
    setReportPhotoIds(next)
    setPhotoSelectReady(true)
  }, [allSitePhotos, photoSelectReady])

  const selectedReportPhotos = useMemo(
    () =>
      allSitePhotos
        .filter((p) => reportPhotoIds[p.id] && p.previewUrl)
        .slice(0, SITE_REPORT_PHOTO_LIMIT),
    [allSitePhotos, reportPhotoIds],
  )
  const selectedReportCount = selectedReportPhotos.length

  function toggleReportPhoto(id: string) {
    setReportPhotoIds((prev) => {
      const on = Boolean(prev[id])
      if (on) return { ...prev, [id]: false }
      const current = Object.values(prev).filter(Boolean).length
      if (current >= SITE_REPORT_PHOTO_LIMIT) {
        window.alert(`報告照片最多 ${SITE_REPORT_PHOTO_LIMIT} 張`)
        return prev
      }
      return { ...prev, [id]: true }
    })
  }

  const membersQuery = useQuery({
    queryKey: ['site-members', siteId],
    enabled: Boolean(siteId && user),
    queryFn: async () => {
      if (!siteId) return []
      return formal
        ? supabaseRepos.listSiteMemberIds(siteId)
        : localDb.listSiteMembers(siteId)
    },
  })

  const orgUsersQuery = useQuery({
    queryKey: ['org-users-for-sites'],
    enabled: Boolean(user && isBoss),
    queryFn: async () => {
      if (!user) return []
      if (formal) return supabaseRepos.listActiveOrgMembers(user)
      return localDb
        .getUsers()
        .filter(
          (u) =>
            u.accountStatus !== 'disabled' &&
            !(u.name ?? '').includes('（已刪除）'),
        )
    },
  })

  useEffect(() => {
    setMemberDraft(membersQuery.data ?? [])
  }, [membersQuery.data])

  const saveMembers = useMutation({
    mutationFn: async () => {
      if (!user || !siteId) throw new Error('尚未登入')
      if (formal) await supabaseRepos.setSiteMembers(user, siteId, memberDraft)
      else localDb.setSiteMembers(user, siteId, memberDraft)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['site-members', siteId] })
      void queryClient.invalidateQueries({ queryKey: ['sites'] })
    },
  })

  if (isLoading) return <div className="empty">載入工地…</div>
  if (isError) {
    return (
      <div className="panel stack">
        <strong>無法載入工地</strong>
        <p style={{ color: 'var(--danger)', margin: 0 }}>
          {(error as Error)?.message || '請回列表重試'}
        </p>
        <Link to="/sites">回工地列表</Link>
      </div>
    )
  }
  if (!site) {
    return (
      <div className="panel stack">
        <strong>找不到工地</strong>
        <p className="muted" style={{ margin: 0 }}>
          連結可能含無效 ID，請從工地列表重新進入。
        </p>
        <Link to="/sites">回工地列表</Link>
      </div>
    )
  }

  const canAssign =
    site.status !== 'closed' &&
    Boolean(openShift) &&
    openShift?.status === 'clocked_in' &&
    openShift.siteId !== site.id

  const canManage = formal || isBoss || canDeleteSite
  const tabs: { id: SiteTab; label: string; icon: WorkIconName }[] = [
    { id: 'overview', label: '概覽', icon: 'home' },
    { id: 'records', label: '施工', icon: 'document' },
    { id: 'photos', label: '照片', icon: 'camera' },
    { id: 'finance', label: '帳務', icon: 'wallet' },
    ...(canManage ? [{ id: 'manage' as const, label: '管理', icon: 'settings' as const }] : []),
  ]
  const activeTab = tab === 'manage' && !canManage ? 'overview' : tab

  return (
    <div className="stack fade-up workspace-site-detail">
      <section className="workspace-site-hero stack">
        <Link to="/sites" className="workspace-site-back">
          ← 工地列表
        </Link>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="badge">
            {site.kind === 'formal' ? '正式工程' : '臨時維修'}
          </span>
          <span className={`badge ${site.status === 'closed' ? 'cancel' : site.status === 'active' ? 'ok' : 'pending'}`}>
            {SITE_STATUS_LABELS[site.status]}
          </span>
        </div>
        <h1>{site.name}</h1>
        <p className="workspace-site-address">
          {site.customerName || site.address ? (
            <>
              {site.customerName ? <span>{site.customerName}</span> : null}
              {site.customerName && site.address ? ' · ' : null}
              {addressNavUrl ? (
                <a
                  href={addressNavUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: 'inherit', textDecoration: 'underline' }}
                >
                  {site.address!.trim()}（導航）
                </a>
              ) : site.address ? (
                <span>{site.address}</span>
              ) : null}
            </>
          ) : (
            '尚未填寫客戶或地址'
          )}
        </p>
      </section>
      <nav className="workspace-site-tabs" aria-label="工地功能">
        {tabs.map(item => (
          <button key={item.id} type="button" className={activeTab === item.id ? 'is-active' : ''} aria-pressed={activeTab === item.id} aria-controls={`site-tab-${item.id}`} onClick={() => setTab(item.id)}>
            <WorkIcon name={item.icon} /><span>{item.label}</span>
          </button>
        ))}
      </nav>
      <div className="stack workspace-site-tab-content" id="site-tab-overview" hidden={activeTab !== 'overview'}>
      <section className="panel stack">
        <h2 className="workspace-section-title">今日操作</h2>
        {canAssign ? (
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={isAssigningSite}
            onClick={() =>
              void assignSite({
                siteId: site.id,
                jobType: site.kind === 'repair' ? 'repair' : 'project',
              })
            }
          >
            {isAssigningSite ? '切換中…' : '切換到此工地（不需重新打卡）'}
          </button>
        ) : openShift?.siteId === site.id ? (
          <p className="muted" style={{ margin: 0 }}>
            你目前已在此工地上班中。
          </p>
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            先到首頁一鍵上班，再回來補登或切換工地。
          </p>
        )}
        <div className="workspace-shortcuts">
          <Link to={`/reports?siteId=${site.id}`}>
            <WorkIcon name="document" />施工回報
          </Link>
          <Link to={`/photos?siteId=${site.id}`}>
            <WorkIcon name="camera" />施工照片
          </Link>
          <Link to={`/expenses`}>
            <WorkIcon name="wallet" />支出／收款
          </Link>
          {canViewQuotes ? (
            <Link to={`/quotes?siteId=${encodeURIComponent(site.id)}`}>
              <WorkIcon name="document" />報價
            </Link>
          ) : null}
        </div>
      </section>
      </div>
      <div className="stack workspace-site-tab-content" id="site-tab-records" hidden={activeTab !== 'records'}>
      <section className="panel stack">
        <div className="row between">
          <strong>施工回報</strong>
          <Link to={`/reports?siteId=${site.id}`}>全部</Link>
        </div>
        {reports.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>尚無回報</p>
        ) : (
          reports.slice(0, 5).map((report) => (
            <div key={report.id} className="stack" style={{ gap: 4 }}>
              <p style={{ margin: 0 }}>
                {report.body || '（僅照片）'} · {report.authorName || '未知'}
              </p>
              <span className="muted" style={{ fontSize: '0.85rem' }}>
                {new Date(report.createdAt).toLocaleString('zh-TW', {
                  timeZone: 'Asia/Taipei',
                })}
              </span>
            </div>
          ))
        )}
      </section>
      {formal ? (
        <section className="panel stack">
          <div className="row between">
            <strong>施工日誌</strong>
            <span className="muted" style={{ fontSize: '0.85rem' }}>
              每日一則
            </span>
          </div>
          {logs.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              尚無日誌。
            </p>
          ) : (
            logs.slice(0, 7).map((log) => (
              <div key={log.id} className="site-link stack">
                <div className="row between">
                  <strong style={{ margin: 0 }}>{log.logDate}</strong>
                  <span className={`badge ${log.status === 'published' ? 'ok' : ''}`}>
                    {log.status === 'published'
                      ? `已發布 v${log.currentVersion}`
                      : '草稿'}
                  </span>
                </div>
                <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
                  回報 {log.summary.reportCount} · 照片 {log.summary.photoCount} · 缺失{' '}
                  {log.summary.defectCount} · 出勤 {log.summary.attendanceCount}
                </p>
                {log.status === 'draft' ? (
                  <>
                    <textarea
                      rows={6}
                      value={logDrafts[log.id] ?? log.body}
                      onChange={(e) =>
                        setLogDrafts((prev) => ({ ...prev, [log.id]: e.target.value }))
                      }
                    />
                    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={isSaving}
                        onClick={() =>
                          void saveBody({
                            logId: log.id,
                            body: logDrafts[log.id] ?? log.body,
                          })
                        }
                      >
                        {isSaving ? '儲存中…' : '儲存草稿'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-steel"
                        disabled={isPublishing}
                        onClick={() => void publish(log.id)}
                      >
                        {isPublishing ? '發布中…' : '確認發布'}
                      </button>
                    </div>
                    {publishError ? (
                      <p style={{ color: 'var(--danger)', margin: 0 }}>
                        {publishError.message}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <pre
                    style={{
                      margin: 0,
                      whiteSpace: 'pre-wrap',
                      fontFamily: 'inherit',
                      fontSize: '0.9rem',
                    }}
                  >
                    {log.body}
                  </pre>
                )}
              </div>
            ))
          )}
        </section>
      ) : null}
      {formal ? (
        <section className="panel stack">
          <strong>缺失／複驗</strong>
          <form
            className="stack"
            onSubmit={(e: FormEvent) => {
              e.preventDefault()
              void createDefect({
                title: defectTitle,
                detail: defectDetail,
                severity: defectSeverity,
              }).then(() => {
                setDefectTitle('')
                setDefectDetail('')
                setDefectSeverity('normal')
              })
            }}
          >
            <div className="field">
              <label htmlFor="defect-title">缺失標題</label>
              <input
                id="defect-title"
                value={defectTitle}
                onChange={(e) => setDefectTitle(e.target.value)}
                required
                placeholder="例如：浴室地漏堵塞"
              />
            </div>
            <div className="field">
              <label htmlFor="defect-detail">說明</label>
              <textarea
                id="defect-detail"
                rows={2}
                value={defectDetail}
                onChange={(e) => setDefectDetail(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="defect-severity">嚴重度</label>
              <select
                id="defect-severity"
                value={defectSeverity}
                onChange={(e) =>
                  setDefectSeverity(e.target.value as DefectSeverity)
                }
              >
                <option value="normal">一般</option>
                <option value="safety">安全（P0）</option>
              </select>
            </div>
            {defectCreateError ? (
              <p style={{ color: 'var(--danger)', margin: 0 }}>
                {defectCreateError.message}
              </p>
            ) : null}
            <button
              className="btn btn-steel"
              type="submit"
              disabled={isCreatingDefect || !defectTitle.trim()}
            >
              {isCreatingDefect ? '新增中…' : '新增缺失'}
            </button>
          </form>

          {defects.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>尚無缺失</p>
          ) : (
            defects.map((d) => (
              <div key={d.id} className="site-link stack">
                <div className="row between">
                  <strong style={{ margin: 0 }}>{d.title}</strong>
                  <span className="badge">
                    {d.severity === 'safety' ? '安全' : '一般'} · {d.status}
                  </span>
                </div>
                {d.detail ? (
                  <p className="muted" style={{ margin: 0 }}>
                    {d.detail}
                  </p>
                ) : null}
                <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
                  {d.reporterName || '未知'} ·{' '}
                  {new Date(d.createdAt).toLocaleString('zh-TW', {
                    timeZone: 'Asia/Taipei',
                  })}
                </p>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  {d.status === 'open' ? (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={isAdvancing}
                      onClick={() =>
                        void advanceDefect({
                          defectId: d.id,
                          action: 'fix',
                          note: '已改善',
                        })
                      }
                    >
                      標記已改善
                    </button>
                  ) : null}
                  {d.status === 'fixed' ? (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={isAdvancing}
                      onClick={() =>
                        void advanceDefect({
                          defectId: d.id,
                          action: 'reinspect',
                          note: '複驗通過',
                        })
                      }
                    >
                      複驗通過
                    </button>
                  ) : null}
                  {d.status === 'fixed' && d.severity === 'normal' ? (
                    <button
                      type="button"
                      className="btn btn-steel"
                      disabled={isAdvancing}
                      onClick={() =>
                        void advanceDefect({ defectId: d.id, action: 'close' })
                      }
                    >
                      結案
                    </button>
                  ) : null}
                  {d.status === 'reinspected' ? (
                    <button
                      type="button"
                      className="btn btn-steel"
                      disabled={isAdvancing}
                      onClick={() =>
                        void advanceDefect({ defectId: d.id, action: 'close' })
                      }
                    >
                      結案
                    </button>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </section>
      ) : null}
      <section className="panel stack">
        <strong>
          施工報告照片（已選 {selectedReportCount}/{SITE_REPORT_PHOTO_LIMIT}）
        </strong>
        {allSitePhotos.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            尚無照片可納入報告
          </p>
        ) : (
          <>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  const next: Record<string, boolean> = {}
                  for (const p of allSitePhotos.slice(0, SITE_REPORT_PHOTO_LIMIT)) {
                    next[p.id] = true
                  }
                  setReportPhotoIds(next)
                }}
              >
                選最近 {Math.min(SITE_REPORT_PHOTO_LIMIT, allSitePhotos.length)} 張
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setReportPhotoIds({})}
              >
                清空選取
              </button>
            </div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {allSitePhotos.slice(0, 80).map((photo) => (
                <label
                  key={photo.id}
                  style={{
                    position: 'relative',
                    display: 'block',
                    width: 88,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(reportPhotoIds[photo.id])}
                    onChange={() => toggleReportPhoto(photo.id)}
                    style={{ position: 'absolute', top: 6, left: 6, zIndex: 1 }}
                  />
                  <img
                    src={photo.previewUrl!}
                    alt=""
                    style={{
                      width: 88,
                      height: 88,
                      objectFit: 'cover',
                      borderRadius: 8,
                      display: 'block',
                      outline: reportPhotoIds[photo.id]
                        ? '2px solid var(--color-link)'
                        : 'none',
                    }}
                  />
                </label>
              ))}
            </div>
          </>
        )}
      </section>
      <section className="panel stack">
        <h2 className="workspace-section-title">匯出施工報告</h2>
        {formal ? (
          <div className="grid-2">
            <div className="field">
              <label htmlFor="report-from">報告起始日</label>
              <input
                id="report-from"
                type="date"
                value={reportFrom}
                onChange={(e) => setReportFrom(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="report-to">報告結束日</label>
              <input
                id="report-to"
                type="date"
                value={reportTo}
                onChange={(e) => setReportTo(e.target.value)}
              />
            </div>
          </div>
        ) : (
          <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
            施工報告匯出需正式模式（含日誌／回報／缺失／照片）。若無資料不會產生空白 PDF。
          </p>
        )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={exportingReport || !formal}
            onClick={() => {
              void (async () => {
                if (!site || !siteId) return
                setExportingReport(true)
                try {
                  const allQuotes = await supabaseRepos.listQuotations()
                  const accepted = allQuotes.filter(
                    (q) =>
                      q.projectId === siteId && q.workflowStatus === 'accepted',
                  )
                  const acceptedQuotes = await Promise.all(
                    accepted.map(async (quote) => ({
                      quote,
                      items: await supabaseRepos.listQuotationItems(quote.id),
                    })),
                  )
                  const blob = await generateSiteReportPdfBlob({
                    site,
                    logs,
                    reports,
                    defects,
                    acceptedQuotes,
                    photos: selectedReportPhotos.map((p) => ({
                      previewUrl: p.previewUrl!,
                      photoType: p.photoType,
                      createdAt: p.createdAt,
                      uploaderName: p.uploaderName,
                    })),
                    rangeStart: reportFrom || (site.createdAt || '').slice(0, 10),
                    rangeEnd: reportTo || taipeiDateString(),
                  })
                  downloadBlob(blob, siteReportPdfFilename(site.name))
                } catch (e) {
                  window.alert((e as Error).message)
                } finally {
                  setExportingReport(false)
                }
              })()
            }}
          >
            {exportingReport ? '匯出報告中…' : '匯出施工報告'}
          </button>
      </section>
      </div>
      <div className="stack workspace-site-tab-content" id="site-tab-photos" hidden={activeTab !== 'photos'}>
      <section className="panel stack">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <strong>施工照片（{allSitePhotos.length}）</strong>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Link className="btn btn-ghost" to={`/photos?siteId=${siteId}`}>
              管理
            </Link>
            <button
              type="button"
              className="btn btn-steel"
              disabled={exportingPdf || allSitePhotos.length === 0}
              onClick={() => {
                void (async () => {
                  if (!site) return
                  setExportingPdf(true)
                  try {
                    const withUrl = allSitePhotos.filter((p) => p.previewUrl)
                    const blob = await generateSitePhotosPdfBlob({
                      siteName: site.name,
                      photos: withUrl.map((p) => ({
                        previewUrl: p.previewUrl!,
                        photoType: p.photoType,
                        createdAt: p.createdAt,
                        uploaderName: p.uploaderName,
                      })),
                    })
                    downloadBlob(blob, sitePhotosPdfFilename(site.name))
                  } catch (e) {
                    window.alert((e as Error).message)
                  } finally {
                    setExportingPdf(false)
                  }
                })()
              }}
            >
              {exportingPdf ? '匯出中…' : '匯出照片 PDF'}
            </button>
          </div>
        </div>
        {sitePhotos.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>尚無已歸檔照片</p>
        ) : (
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {sitePhotos.map((photo) =>
              photo.previewUrl ? (
                <button
                  key={photo.id}
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: 0, border: 'none', background: 'transparent' }}
                  onClick={() => setPreviewUrl(photo.previewUrl!)}
                >
                  <img
                    src={photo.previewUrl}
                    alt="工地照片"
                    style={{
                      width: 96,
                      height: 96,
                      objectFit: 'cover',
                      borderRadius: 8,
                      display: 'block',
                    }}
                  />
                </button>
              ) : null,
            )}
          </div>
        )}
      </section>
      </div>
      <div className="stack workspace-site-tab-content" id="site-tab-finance" hidden={activeTab !== 'finance'}>
      <section className="panel stack">
        <div className="row between">
          <strong>相關支出／收款</strong>
          <Link className="btn btn-ghost" to="/expenses">
            到收支管理
          </Link>
        </div>
        <div className="workspace-site-money-grid">
          <div><small>已確認支出</small><strong>NT$ {expenseConfirmed.toLocaleString()}</strong><span>待審 NT$ {expensePending.toLocaleString()}</span></div>
          <div><small>已確認收款</small><strong>NT$ {receiptConfirmed.toLocaleString()}</strong><span>待確認 NT$ {receiptPending.toLocaleString()}</span></div>
        </div>
        {siteReceiptProgress ? (
          <p style={{ margin: 0, fontSize: '0.88rem' }}>
            工地累計已收 NT$
            {siteReceiptProgress.confirmedTotal.toLocaleString()}
            {siteReceiptProgress.contractAmount > 0
              ? ` · 合約 NT$${siteReceiptProgress.contractAmount.toLocaleString()} · 尚欠 NT$${(siteReceiptProgress.remaining ?? 0).toLocaleString()}（${siteReceiptProgress.progressPct ?? 0}%）${siteReceiptProgress.overReceived ? ' · 超收' : ''}`
              : ' · 尚無已接受報價（僅顯示累計）'}
          </p>
        ) : null}
        {relatedExpenses.length === 0 && relatedReceipts.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>尚無標記此工地的收支</p>
        ) : (
          <>
            {relatedExpenses.slice(0, 8).map((e) => (
              <div key={e.id} className="site-link">
                <strong style={{ margin: 0 }}>{e.item}</strong>
                <p className="muted" style={{ margin: 0 }}>
                  支出 · NT${Number(e.amount).toLocaleString()} ·{' '}
                  {EXPENSE_STATUS_LABELS[e.status]}
                </p>
              </div>
            ))}
            {relatedReceipts.slice(0, 8).map((r) => (
              <div key={r.id} className="site-link">
                <strong style={{ margin: 0 }}>
                  {r.siteSequenceNo != null
                    ? `第 ${r.siteSequenceNo} 次 · `
                    : ''}
                  {r.sourceNote || '收款'}
                </strong>
                <p className="muted" style={{ margin: 0 }}>
                  收款 · NT${Number(r.amount).toLocaleString()} ·{' '}
                  {r.receivedOn || ''} · {RECEIPT_STATUS_LABELS[r.status]}
                </p>
              </div>
            ))}
          </>
        )}
      </section>
      {canViewQuotes && (quotesQuery.data ?? []).length > 0 ? (
        <section className="panel stack">
          <div className="row between">
            <strong>相關報價</strong>
            <Link to={`/quotes?siteId=${encodeURIComponent(site.id)}`}>本案全部</Link>
          </div>
          {(quotesQuery.data ?? []).slice(0, 3).map((q) => (
            <Link key={q.id} className="site-link" to={`/quotes/${q.id}`}>
              <h3>{q.title}</h3>
              <p>{q.workflowStatus || q.status}</p>
            </Link>
          ))}
        </section>
      ) : null}
      {isBoss && temporaryLocations.length > 0 ? (
        <section className="panel stack">
          <div>
            <strong>合併暫存地點</strong>
            <p className="muted" style={{ margin: '4px 0 0' }}>
              將尚未建立工地時登記的支出、收款與代墊，一次轉入「{site.name}」。
            </p>
          </div>
          <div className="field">
            <label htmlFor="merge-temporary-location">選擇暫存地點</label>
            <select
              id="merge-temporary-location"
              value={temporaryLocationToMerge}
              onChange={(e) => setTemporaryLocationToMerge(e.target.value)}
            >
              <option value="">請選擇</option>
              {temporaryLocations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </div>
          {mergeTemporaryLocationError ? (
            <p style={{ color: 'var(--danger)', margin: 0 }}>
              {(mergeTemporaryLocationError as Error).message}
            </p>
          ) : null}
          <button
            type="button"
            className="btn btn-steel"
            disabled={isMergingTemporaryLocation || !temporaryLocationToMerge}
            onClick={() => {
              const location = temporaryLocations.find(
                (x) => x.id === temporaryLocationToMerge,
              )
              if (!location || !siteId) return
              if (
                !window.confirm(
                  `確定把暫存地點「${location.name}」的帳務合併進「${site.name}」？\n\n合併後此暫存地點會停用，原本的支出、收款與代墊都會改掛到這個工地。`,
                )
              ) {
                return
              }
              void mergeTemporaryLocation({
                temporaryLocationId: location.id,
                siteId,
              })
                .then((result) => {
                  setTemporaryLocationToMerge('')
                  const expenseCount = result?.expenseCount ?? 0
                  const receiptCount = result?.receiptCount ?? 0
                  const advanceCount = result?.advanceCount ?? 0
                  window.alert(
                    `合併完成：支出 ${expenseCount} 筆、收款 ${receiptCount} 筆、代墊 ${advanceCount} 筆。`,
                  )
                })
                .catch((error) => window.alert((error as Error).message))
            }}
          >
            {isMergingTemporaryLocation ? '合併中…' : '合併進此工地'}
          </button>
        </section>
      ) : null}
      </div>
      {canManage ? (
      <div className="stack workspace-site-tab-content" id="site-tab-manage" hidden={activeTab !== 'manage'}>
      <section className="panel stack">
        <h2 className="workspace-section-title">工地設定</h2>
        {formal && isBoss && !detailsDraft ? (
          <button type="button" className="btn btn-ghost" onClick={() => {
            setDetailsSaved(false)
            setDetailsError('')
            setDetailsDraft({ name: site.name, customerName: site.customerName || '', address: site.address || '' })
          }}>編輯工地</button>
        ) : null}
        {formal && isBoss && detailsDraft ? (
          <form className="stack" onSubmit={async (event) => {
            event.preventDefault()
            if (isUpdatingDetails || !detailsDraft.name.trim()) return
            setDetailsError('')
            try {
              await updateSiteDetails({ siteId: site.id, ...detailsDraft })
              setDetailsDraft(null)
              setDetailsSaved(true)
            } catch (e) {
              setDetailsError(toUserMessage(e, '無法更新工地資料'))
            }
          }}>
            <strong>編輯工地資料</strong>
            <div className="field"><label htmlFor="edit-site-name">工地名稱</label>
              <input id="edit-site-name" required disabled={isUpdatingDetails} value={detailsDraft.name} onChange={(e) => setDetailsDraft({ ...detailsDraft, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="edit-site-customer">客戶名稱</label>
              <input id="edit-site-customer" disabled={isUpdatingDetails} value={detailsDraft.customerName} onChange={(e) => setDetailsDraft({ ...detailsDraft, customerName: e.target.value })} /></div>
            <div className="field"><label htmlFor="edit-site-address">工地地址</label>
              <input id="edit-site-address" disabled={isUpdatingDetails} value={detailsDraft.address} onChange={(e) => setDetailsDraft({ ...detailsDraft, address: e.target.value })} /></div>
            <p className="muted">儲存後將更新導航地址，不影響既有報價及施工紀錄。</p>
            {detailsError ? <p role="alert" style={{ color: 'var(--danger)' }}>{detailsError}</p> : null}
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-ghost" disabled={isUpdatingDetails} onClick={() => { setDetailsDraft(null); setDetailsError('') }}>取消</button>
              <button type="submit" className="btn btn-primary" disabled={isUpdatingDetails || !detailsDraft.name.trim()}>{isUpdatingDetails ? '儲存中…' : '儲存變更'}</button>
            </div>
          </form>
        ) : null}
        {detailsSaved ? <p role="status">工地資料已更新</p> : null}
        {isBoss ? (
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {site.status !== 'closed' ? (
              <button
                type="button"
                className="btn btn-steel"
                disabled={isUpdatingStatus}
                onClick={() => {
                  if (
                    !window.confirm(
                      '確定結案？結案後不會再出現在 LINE 選工地，網站可於「已結案」查看。',
                    )
                  ) {
                    return
                  }
                  void updateSiteStatus({
                    siteId: site.id,
                    status: 'closed',
                  }).catch((e) => window.alert((e as Error).message))
                }}
              >
                {isUpdatingStatus ? '更新中…' : '結案'}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-steel"
                disabled={isUpdatingStatus}
                onClick={() => {
                  void updateSiteStatus({
                    siteId: site.id,
                    status: 'active',
                  }).catch((e) => window.alert((e as Error).message))
                }}
              >
                {isUpdatingStatus ? '更新中…' : '重開工程'}
              </button>
            )}
            {site.status !== 'warranty' ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={isUpdatingStatus}
                onClick={() => {
                  void updateSiteStatus({
                    siteId: site.id,
                    status: 'warranty',
                  }).catch((e) => window.alert((e as Error).message))
                }}
              >
                標為保固中
              </button>
            ) : null}
          </div>
        ) : null}
        {formal ? (
          <div className="stack" style={{ gap: 8 }}>
            <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
              保固到期：{site.warrantyUntil || '未設定'}
            </p>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <input
                type="date"
                value={warrantyDraft || site.warrantyUntil || ''}
                onChange={(e) => setWarrantyDraft(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-ghost"
                disabled={isUpdatingWarranty}
                onClick={() =>
                  void updateWarranty({
                    siteId: site.id,
                    warrantyUntil: (warrantyDraft || site.warrantyUntil || null) as string | null,
                  })
                }
              >
                {isUpdatingWarranty ? '儲存中…' : '儲存保固日'}
              </button>
            </div>
          </div>
        ) : null}
        {canDeleteSite && formal && user ? (
          <SitePurgePanel key={site.id} actor={user} siteId={site.id} onDeleted={message => {
            void queryClient.invalidateQueries()
            navigate('/sites', { replace: true, state: { purgeMessage: message } })
          }} />
        ) : canDeleteSite ? (
          <button
            type="button"
            className="btn btn-danger"
            disabled={isDeletingSite}
            onClick={() => {
              void (async () => {
                try {
                  const impact = await getSiteDeleteImpact(site.id)
                  if (impact.blocked) {
                    window.alert(
                      `${impact.blockReason || '不可刪除'}\n\n可改按「結案」封存案件。`,
                    )
                    return
                  }
                  const lines = [
                    `將刪除案件「${impact.siteName}」`,
                    '',
                    ...impact.handlingLines,
                    '',
                    '此操作無法復原。確定繼續？',
                  ]
                  if (!window.confirm(lines.join('\n'))) return
                  await deleteSite(site.id)
                  navigate('/sites')
                } catch (e) {
                  window.alert((e as Error).message)
                }
              })()
            }}
          >
            {isDeletingSite ? '刪除中…' : '刪除整個案件'}
          </button>
        ) : null}
      </section>
      {isBoss && siteId ? (
        <section className="panel stack">
          <strong>有權限工地成員</strong>
          {(orgUsersQuery.data ?? directory)
            .filter((u) => u.role === 'employee')
            .map((u) => {
              const checked = memberDraft.includes(u.id)
              return (
                <label key={u.id} className="row" style={{ gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      setMemberDraft((prev) =>
                        e.target.checked
                          ? [...prev, u.id]
                          : prev.filter((id) => id !== u.id),
                      )
                    }}
                  />
                  <span>
                    {u.name}
                    {u.jobTitle ? ` · ${u.jobTitle}` : ''}
                  </span>
                </label>
              )
            })}
          <button
            type="button"
            className="btn btn-steel"
            disabled={saveMembers.isPending}
            onClick={() => void saveMembers.mutateAsync()}
          >
            {saveMembers.isPending ? '儲存中…' : '儲存工地權限'}
          </button>
          {saveMembers.error ? (
            <p style={{ color: 'var(--danger)', margin: 0 }}>
              {toUserMessage(saveMembers.error)}
            </p>
          ) : null}
        </section>
      ) : null}
      </div>
      ) : null}
      {previewUrl ? (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewUrl(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.82)',
            zIndex: 80,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <img
            src={previewUrl}
            alt="預覽"
            style={{
              maxWidth: '100%',
              maxHeight: '85vh',
              objectFit: 'contain',
              borderRadius: 8,
            }}
          />
        </div>
      ) : null}
    </div>
  )
}
