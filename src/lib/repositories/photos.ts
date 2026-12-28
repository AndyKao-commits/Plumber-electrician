import { signSiteMedia, downloadSiteMedia, uploadWebMedia, removeSiteMedia, useR2Write } from '@/lib/siteMedia'
import { optionalUuid, requireUuid } from '@/lib/ids'
import { assertPhotoType } from '@/domain/photoTypes'
import type { PhotoUpload } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { sb } from './client'
import type { RepositoryContext } from './context'

export const photosRepos = {
  async listPhotoUploads(siteId?: string | null): Promise<PhotoUpload[]> {
    let q = sb()
      .from('photo_uploads')
      .select(
        'id, organization_id, uploaded_by, site_id, photo_type, storage_path, content_type, byte_size, source, status, created_at',
      )
      .neq('status', 'discarded')
      // Finance attachments must not appear in construction galleries or reports.
      .neq('source', 'app-receipt')
      .not('storage_path', 'like', '%/receipt-%')
      .order('created_at', { ascending: false })
      .limit(200)
    if (siteId) {
      q = q.eq('site_id', requireUuid(siteId, '工地'))
    }
    const { data, error } = await q
    if (error) throw new AppError(toUserMessage(error, '無法載入施工照片'))

    const rows = data ?? []
    const uploaderIds = [...new Set(rows.map((r) => String(r.uploaded_by)))]
    const siteIds = [
      ...new Set(
        rows
          .map((r) => r.site_id as string | null)
          .filter((id): id is string => Boolean(id)),
      ),
    ]

    const nameByUser = new Map<string, string>()
    if (uploaderIds.length > 0) {
      const { data: profiles } = await sb()
        .from('profiles')
        .select('id, name')
        .in('id', uploaderIds)
      for (const p of profiles ?? []) {
        nameByUser.set(String(p.id), String(p.name))
      }
    }

    const nameBySite = new Map<string, string>()
    if (siteIds.length > 0) {
      const { data: sites } = await sb().from('sites').select('id, name').in('id', siteIds)
      for (const s of sites ?? []) {
        nameBySite.set(String(s.id), String(s.name))
      }
    }

    const paths = rows.map((r) => String(r.storage_path))
    const previewByPath = await signSiteMedia(sb(), paths)

    return rows.map((row) => ({
      id: String(row.id),
      organizationId: String(row.organization_id),
      uploadedBy: String(row.uploaded_by),
      uploaderName: nameByUser.get(String(row.uploaded_by)),
      siteId: row.site_id ? String(row.site_id) : null,
      siteName: row.site_id ? nameBySite.get(String(row.site_id)) ?? null : null,
      photoType: (row.photo_type as PhotoUpload['photoType']) ?? 'unclassified',
      storagePath: String(row.storage_path),
      contentType: row.content_type ? String(row.content_type) : null,
      byteSize: row.byte_size == null ? null : Number(row.byte_size),
      source: String(row.source),
      status: row.status as PhotoUpload['status'],
      previewUrl: previewByPath.get(String(row.storage_path)) ?? null,
      createdAt: String(row.created_at),
    }))
  },

  async linkPhotoUpload(
    photoId: string,
    siteId: string,
    photoType?: string | null,
  ): Promise<void> {
    const type = assertPhotoType(photoType || 'unclassified')
    const { error } = await sb()
      .from('photo_uploads')
      .update({
        site_id: requireUuid(siteId, '工地'),
        photo_type: type,
        status: 'linked',
      })
      .eq('id', requireUuid(photoId, '照片'))
    if (error) throw new AppError(toUserMessage(error, '無法指定工地'))
  },

  async classifyPhotoUpload(
    photoId: string,
    photoType: string,
  ): Promise<void> {
    const type = assertPhotoType(photoType)
    const { error } = await sb()
      .from('photo_uploads')
      .update({ photo_type: type })
      .eq('id', requireUuid(photoId, '照片'))
    if (error) throw new AppError(toUserMessage(error, '無法更新照片分類'))
  },

  async discardPhotoUpload(photoId: string): Promise<void> {
    const { error } = await sb()
      .from('photo_uploads')
      .update({ status: 'discarded' })
      .eq('id', requireUuid(photoId, '照片'))
    if (error) throw new AppError(toUserMessage(error, '無法捨棄照片'))
  },

  // Explicit user-initiated cleanup of an already committed site deletion.
  // No automatic retry; missing objects can be confirmed on a new manual action.
  async confirmSiteMediaCleanup(siteId: string, assertConnected: () => void): Promise<number> {
    const id = requireUuid(siteId, '工地')
    assertConnected()
    const { data, error } = await sb().rpc('get_site_purge_cleanup', { p_site_id: id })
    if (error) throw new AppError(toUserMessage(error, '無法確認工地附件清除範圍'))
    const rows = data as Array<{ storage_path: string; object_exists: boolean }> | null
    if (!Array.isArray(rows) || rows.some(row => !row || typeof row.storage_path !== 'string' || !row.storage_path || typeof row.object_exists !== 'boolean')
      || new Set(rows.map(row => row.storage_path)).size !== rows.length) {
      throw new AppError('附件清除狀態未確認，請人工核對')
    }
    try {
      assertConnected()
      const paths = rows.filter(row => row.object_exists).map(row => row.storage_path)
      if (paths.length) {
        await removeSiteMedia(sb(), paths, assertConnected)
      }
      assertConnected()
      const { data: confirmed, error: confirmError } = await sb().rpc('confirm_site_purge_cleanup', { p_site_id: id })
      if (confirmError || confirmed !== rows.length) throw new AppError('附件清除尚未確認完成')
      return confirmed
    } catch {
      throw new AppError('工地資料已刪除，附件可能尚未全部清除。請人工確認後主動重新操作；不會自動補送。')
    }
  },

  async deletePhotoUploads(photoIds: string[], assertConnected?: () => void): Promise<number> {
    const ids = [...new Set(photoIds.map((id) => requireUuid(id, '照片')))]
    if (ids.length === 0) return 0
    assertConnected?.()
    const { data, error } = await sb().rpc('prepare_construction_photo_delete', { p_ids: ids })
    if (error) throw new AppError(toUserMessage(error, '無法確認照片刪除權限'))
    const rows = data as Array<{ id: string; storage_path: string; object_exists: boolean }> | null
    if (!Array.isArray(rows) || rows.length !== ids.length || new Set(rows.map(row => row.id)).size !== ids.length
      || rows.some(row => !ids.includes(row.id) || !row.storage_path || typeof row.object_exists !== 'boolean')) {
      throw new AppError('照片刪除狀態未確認，請重新整理後再操作')
    }
    try {
      assertConnected?.()
      const paths = rows.filter(row => row.object_exists).map(row => row.storage_path)
      if (paths.length) {
        await removeSiteMedia(sb(), paths, assertConnected)
      }
      assertConnected?.()
      const { data: deleted, error: confirmError } = await sb().rpc('confirm_construction_photo_delete', { p_ids: ids })
      if (confirmError || deleted !== ids.length) throw new AppError('照片刪除尚未確認完成')
      return deleted
    } catch {
      throw new AppError('照片刪除尚未確認完成，可能已有部分檔案移除。請重新整理後人工確認，再決定是否重新操作；不會自動補送。')
    }
  },

  async downloadPhotoBlobs(
    photos: Array<{ id: string; storagePath: string; contentType?: string | null }>,
  ): Promise<Array<{ id: string; blob: Blob; filename: string }>> {
    const out: Array<{ id: string; blob: Blob; filename: string }> = []
    for (const photo of photos) {
      const { data, error } = await downloadSiteMedia(sb(), photo.storagePath)
      if (error || !data) {
        throw new AppError(toUserMessage(error, '無法下載照片'))
      }
      const ext = photo.storagePath.includes('.')
        ? photo.storagePath.split('.').pop() || 'jpg'
        : photo.contentType === 'image/png' ? 'png' : photo.contentType === 'image/webp' ? 'webp' : 'jpg'
      out.push({
        id: photo.id,
        blob: data,
        filename: `photo-${photo.id.slice(0, 8)}.${ext}`,
      })
    }
    return out
  },

  async uploadAppPhoto(input: {
    file: File
    assertConnected?: () => void
    siteId?: string | null
    photoType?: string | null
  }): Promise<PhotoUpload> {
    const { data: authData, error: authError } = await sb().auth.getUser()
    if (authError) throw new AppError(toUserMessage(authError, '無法讀取登入狀態'))
    if (!authData.user) throw new AppError('尚未登入')

    const me = await this.getCurrentUser()
    if (!me) throw new AppError('找不到個人資料')

    const photoType = assertPhotoType(input.photoType || 'unclassified')
    const siteId = optionalUuid(input.siteId)
    if (!siteId) {
      throw new AppError('請先選擇工地，再上傳照片（工地檔案只顯示該工地）')
    }
    const allowedSites = await this.listSites(me)
    if (!allowedSites.some(site => site.id === siteId)) throw new AppError('無權存取此工地')
    if (await useR2Write(sb())) {
      input.assertConnected?.()
      const data = await uploadWebMedia(sb(), input.file, 'site_photo', siteId, photoType)
      input.assertConnected?.()
      return {
        id: String(data.id), organizationId: String(data.organization_id), uploadedBy: String(data.uploaded_by),
        siteId: data.site_id ? String(data.site_id) : null, photoType,
        storagePath: String(data.storage_path), contentType: String(data.content_type), byteSize: Number(data.byte_size),
        source: String(data.source), status: data.status as PhotoUpload['status'], createdAt: String(data.created_at),
      }
    }
    const mime = input.file.type || 'image/jpeg'
    const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg'
    const path = `${me.organizationId}/${me.id}/${crypto.randomUUID()}.${ext}`

    input.assertConnected?.()
    const { error: uploadError } = await sb().storage.from('site-photos').upload(path, input.file, {
      contentType: mime,
      upsert: false,
    })
    if (uploadError) {
      throw new AppError(toUserMessage(uploadError, '無法上傳照片'))
    }

    // Storage may already have accepted the file. Do not resume the metadata write
    // after a connection interruption; report the incomplete upload for manual review.
    try { input.assertConnected?.() } catch {
      throw new AppError('上傳期間網路中斷，附件可能已上傳但未建立紀錄，請聯絡管理員確認後再操作')
    }
    const { data, error } = await sb()
      .from('photo_uploads')
      .insert({
        organization_id: me.organizationId,
        uploaded_by: me.id,
        site_id: siteId,
        photo_type: photoType,
        storage_path: path,
        content_type: mime,
        byte_size: input.file.size,
        source: 'app',
        status: 'linked',
      })
      .select(
        'id, organization_id, uploaded_by, site_id, photo_type, storage_path, content_type, byte_size, source, status, created_at',
      )
      .single()
    if (error) {
      const { error: cleanupError } = await sb().storage.from('site-photos').remove([path])
      if (cleanupError) throw new AppError('照片資料寫入失敗，且暫存檔清理失敗，請聯絡管理員')
      throw new AppError(toUserMessage(error, '無法寫入照片紀錄，請重新上傳'))
    }

    return {
      id: String(data.id),
      organizationId: String(data.organization_id),
      uploadedBy: String(data.uploaded_by),
      siteId: data.site_id ? String(data.site_id) : null,
      photoType: (data.photo_type as PhotoUpload['photoType']) ?? photoType,
      storagePath: String(data.storage_path),
      contentType: data.content_type ? String(data.content_type) : null,
      byteSize: data.byte_size == null ? null : Number(data.byte_size),
      source: String(data.source),
      status: data.status as PhotoUpload['status'],
      createdAt: String(data.created_at),
    }
  },
} satisfies ThisType<Pick<RepositoryContext, 'getCurrentUser' | 'listSites'>>
