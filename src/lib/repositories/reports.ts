import { signSiteMedia } from '@/lib/siteMedia'
import { isUuid, optionalUuid, requireUuid } from '@/lib/ids'
import type { ConstructionReport } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import type { ConstructionReportDeletePreview } from './deletePreviews'
import { sb } from './client'
import type { RepositoryContext } from './context'

export const reportsRepos = {
  async listConstructionReports(siteId?: string): Promise<ConstructionReport[]> {
    let query = sb()
      .from('construction_reports')
      .select('id, organization_id, site_id, author_id, body, photo_upload_id, created_at')
      .order('created_at', { ascending: false })
      .limit(100)
    if (siteId) {
      query = query.eq('site_id', requireUuid(siteId, '工地'))
    }
    const { data, error } = await query
    if (error) throw new AppError(toUserMessage(error, '無法載入施工回報'))

    const rows = data ?? []
    const siteIds = [...new Set(rows.map((r) => String(r.site_id)))]
    const authorIds = [...new Set(rows.map((r) => String(r.author_id)))]
    const photoIds = rows
      .map((r) => r.photo_upload_id as string | null)
      .filter((id): id is string => Boolean(id))

    const siteNames = new Map<string, string>()
    if (siteIds.length > 0) {
      const { data: sites } = await sb().from('sites').select('id, name').in('id', siteIds)
      for (const s of sites ?? []) siteNames.set(String(s.id), String(s.name))
    }

    const authorNames = new Map<string, string>()
    if (authorIds.length > 0) {
      const { data: profiles } = await sb()
        .from('profiles')
        .select('id, name')
        .in('id', authorIds)
      for (const p of profiles ?? []) authorNames.set(String(p.id), String(p.name))
    }

    const photoPathById = new Map<string, string>()
    if (photoIds.length > 0) {
      const { data: photos } = await sb()
        .from('photo_uploads')
        .select('id, storage_path')
        .in('id', photoIds)
      for (const p of photos ?? []) {
        photoPathById.set(String(p.id), String(p.storage_path))
      }
    }

    const previewByPath = await signSiteMedia(sb(), [...photoPathById.values()])

    return rows.map((row) => {
      const photoId = row.photo_upload_id ? String(row.photo_upload_id) : null
      const path = photoId ? photoPathById.get(photoId) : null
      return {
        id: String(row.id),
        organizationId: String(row.organization_id),
        siteId: String(row.site_id),
        siteName: siteNames.get(String(row.site_id)),
        authorId: String(row.author_id),
        authorName: authorNames.get(String(row.author_id)),
        body: String(row.body ?? ''),
        photoUploadId: photoId,
        photoPreviewUrl: path ? previewByPath.get(path) ?? null : null,
        createdAt: String(row.created_at),
      }
    })
  },

  async getConstructionReportDeletePreview(reportId: string, assertConnected: () => void): Promise<ConstructionReportDeletePreview> {
    const id = requireUuid(reportId, '施工回報')
    assertConnected()
    const { data, error } = await sb().rpc('get_construction_report_delete_preview', { p_report_id: id })
    if (error) throw new AppError(toUserMessage(error, '無法確認施工回報刪除範圍'))
    const preview = data as ConstructionReportDeletePreview | null
    if (!preview || preview.id !== id || (typeof preview.siteId !== 'string' || !isUuid(preview.siteId))
      || (preview.photoUploadId !== null && (typeof preview.photoUploadId !== 'string' || !isUuid(preview.photoUploadId)))
      || preview.photoPreserved !== (preview.photoUploadId !== null)
      || typeof preview.revision !== 'string' || !/^[0-9a-f]{32}$/.test(preview.revision)) {
      throw new AppError('施工回報刪除範圍未確認，請重新整理')
    }
    return preview
  },

  async deleteConstructionReportConfirmed(
    reportId: string,
    preview: ConstructionReportDeletePreview,
    assertConnected: () => void,
    withPhoto = false,
  ): Promise<void> {
    const id = requireUuid(reportId, '施工回報')
    if (preview.id !== id) throw new AppError('施工回報與確認資料不符')
    if (withPhoto && !preview.photoUploadId) throw new AppError('沒有可清除的回報照片')
    assertConnected()
    const rpc = withPhoto ? 'delete_construction_report_with_photo_confirmed' : 'delete_construction_report_confirmed'
    const { data, error } = await sb().rpc(rpc, {
      p_report_id: id,
      p_preview: preview,
    })
    if (error) throw new AppError(toUserMessage(error, '無法刪除施工回報'))
    if (!data || data.id !== id || data.revision !== preview.revision) {
      throw new AppError('施工回報刪除結果未確認，請重新整理後人工核對')
    }
  },

  async createConstructionReport(input: {
    siteId: string
    body?: string
    photoUploadId?: string | null
    assertConnected?: () => void
  }): Promise<ConstructionReport> {
    input.assertConnected?.()
    const me = await this.getCurrentUser()
    if (!me) throw new AppError('尚未登入')

    const body = (input.body ?? '').trim()
    const photoUploadId = optionalUuid(input.photoUploadId)
    if (!body && !photoUploadId) {
      throw new AppError('請填寫文字或附上照片')
    }

    // The database links the pending photo in the same transaction as this insert.
    input.assertConnected?.()
    const { data, error } = await sb()
      .from('construction_reports')
      .insert({
        organization_id: me.organizationId,
        site_id: requireUuid(input.siteId, '工地'),
        author_id: me.id,
        body,
        photo_upload_id: photoUploadId,
      })
      .select('id, organization_id, site_id, author_id, body, photo_upload_id, created_at')
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法建立施工回報'))

    return {
      id: String(data.id),
      organizationId: String(data.organization_id),
      siteId: String(data.site_id),
      authorId: String(data.author_id),
      authorName: me.name,
      body: String(data.body ?? ''),
      photoUploadId: data.photo_upload_id ? String(data.photo_upload_id) : null,
      createdAt: String(data.created_at),
    }
  },
} satisfies ThisType<Pick<RepositoryContext, 'getCurrentUser'>>
