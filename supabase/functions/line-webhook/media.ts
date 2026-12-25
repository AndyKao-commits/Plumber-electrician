import type { DraftRow, Profile, Sb } from './types.ts'

export async function refreshPhotoCount(admin: Sb, draft: DraftRow): Promise<void> {
  const count = await countBatchPhotos(admin, draft)
  draft.draft_payload = { ...draft.draft_payload, photoCount: count }
}

export async function countBatchPhotos(admin: Sb, draft: DraftRow): Promise<number> {
  const batchId = String(draft.draft_payload?.batchId || '')
  if (!batchId) return 0
  const { count, error } = await admin.from('photo_uploads').select('id', { count: 'exact', head: true }).eq('batch_id', batchId).eq('organization_id', draft.organization_id).eq('uploaded_by', draft.profile_id).in('status', ['pending', 'linked'])
  if (error || count === null) throw new Error('batch count failed')
  return count
}

/**
 * Hard-delete a photo batch (DB rows + storage). Used by cancel / expire / switch.
 */
export async function deletePhotoBatch(
  admin: Sb,
  batchId: string,
  organizationId: string,
  profileId: string,
): Promise<{ deleted: number; failed: number; error?: string }> {
  if (!batchId) return { deleted: 0, failed: 0 }
  const { data, error } = await admin.rpc('prepare_line_draft_media_delete', {
    p_org: organizationId, p_user: profileId, p_batch: batchId,
  })
  if (error || !Array.isArray(data)) return { deleted: 0, failed: 0, error: '無法確認待刪照片，請人工確認後再取消' }
  const rows = data as Array<{id: string; storage_path: string; object_exists: boolean}>
  if (rows.length === 0) return { deleted: 0, failed: 0 }
  if (rows.some(r => !r.id || !r.storage_path || typeof r.object_exists !== 'boolean') || new Set(rows.map(r => r.id)).size !== rows.length) {
    return { deleted: 0, failed: rows.length, error: '照片刪除清單未確認' }
  }
  const paths = rows.filter(r => r.object_exists).map(r => r.storage_path)
  try {
    const {data:providerMode,error:modeError}=await admin.rpc('r2_media_mode')
    if(modeError||!['legacy','r2'].includes(providerMode))throw Error('media provider unavailable')
    const r2Paths=paths.filter(path=>providerMode==='r2'||path.split('/')[2]==='r2')
    if(r2Paths.length){
      const {deleteVerifiedR2Media}=await import('../_shared/r2_delete.ts')
      const {createR2}=await import('../_shared/r2.ts')
      const transport=createR2()
      for(const path of r2Paths)await deleteVerifiedR2Media(path,
        ()=>admin.rpc('r2_prepare_line_delete',{p_org:organizationId,p_user:profileId,p_batch:batchId,p_path:path}),
        (name,args)=>admin.rpc(name,args),transport)
    }
    const legacyPaths=paths.filter(path=>providerMode==='legacy'&&path.split('/')[2]!=='r2')
    if(legacyPaths.length){
      const {error:storageError}=await admin.storage.from('site-photos').remove(legacyPaths)
      if(storageError)throw Error('legacy delete unconfirmed')
    }
  }catch{
    return { deleted: 0, failed: rows.length, error: '照片檔案刪除未確認，請人工確認後再取消' }
  }
  const { data: deleted, error: confirmError } = await admin.rpc('confirm_line_draft_media_delete', {
    p_org: organizationId, p_user: profileId, p_batch: batchId, p_ids: rows.map(r => r.id),
  })
  if (confirmError || deleted !== rows.length) return { deleted: 0, failed: rows.length, error: '照片資料刪除未確認，請人工確認後再取消' }
  return { deleted, failed: 0 }
}

export async function storeLineImage(
  admin: Sb | null,
  lineToken: string,
  profile: Profile,
  messageId: string,
  meta: { siteId: string | null; photoType: string; batchId: string },
): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  if (!admin) return { ok: false, error: '收圖失敗：伺服器尚未設定資料庫。' }
  if (!messageId) return { ok: false, error: '收圖失敗：缺少訊息編號。' }

  try {
    const lookup = async () => {
      const { data, error } = await admin.from('photo_uploads').select('storage_path, batch_id').eq('organization_id', profile.organization_id).eq('uploaded_by', profile.id).eq('line_message_id', messageId).maybeSingle()
      if (error) throw new Error('photo lookup failed')
      return data
    }
    const prior = await lookup()
    if (prior) return prior.batch_id === meta.batchId ? { ok: true, path: prior.storage_path } : { ok: false, error: '此照片已在其他批次接收，請重新傳送。' }
    const contentRes = await fetch(`https://api-data.line.me/v2/bot/message/${messageId}/content`, {
      headers: { Authorization: `Bearer ${lineToken}` },
    })
    if (!contentRes.ok) {
      return { ok: false, error: '收圖失敗：無法向 LINE 下載照片。' }
    }

    const contentType = contentRes.headers.get('content-type') || 'image/jpeg'
    const bytes = new Uint8Array(await contentRes.arrayBuffer())
    if (bytes.byteLength === 0) return { ok: false, error: '收圖失敗：檔案是空的。' }
    if (bytes.byteLength > 15 * 1024 * 1024) {
      return { ok: false, error: '收圖失敗：檔案超過 15MB。' }
    }

    const {data:providerMode,error:modeError}=await admin.rpc('r2_media_mode')
    if(modeError||!['legacy','r2'].includes(providerMode))return {ok:false,error:'照片儲存切換中，請稍後重新傳送。'}
    const epoch=profile.canonical_line_epoch
    if(epoch&&providerMode!=='r2')return {ok:false,error:'照片儲存尚未就緒，請稍後重新傳送。'}
    if (providerMode==='r2') {
      const { uploadVerifiedR2Media } = await import('../_shared/r2_upload.ts')
      const { createR2 } = await import('../_shared/r2.ts')
      const { validImage } = await import('../r2-media-upload/handler.ts')
      if (!validImage(bytes, contentType)) return { ok: false, error: '收圖失敗：照片格式無效。' }
      const scope={p_line:profile.line_user_id,p_epoch:epoch,p_batch:meta.batchId,p_photo_type:meta.photoType}
      const result = await uploadVerifiedR2Media({
        id: crypto.randomUUID(), organizationId: profile.organization_id, actorId: profile.id,
        siteId: meta.siteId, purpose: 'line_photo', contentType, bytes,
      }, (name, args) => epoch && name==='r2_reserve_media'
        ? admin.rpc('candidate_reserve_line_media',{...args,...scope})
        : epoch && name==='r2_transition_media' && args.p_action==='claim'
          ? admin.rpc('candidate_claim_line_media',{p_id:args.p_id,p_org:args.p_org,...scope})
          : admin.rpc(name, args), createR2())
      const { error: insertError } = epoch
        ? await admin.rpc('candidate_register_line_media',{p_id:result.id,p_org:profile.organization_id,p_message:messageId,...scope})
        : await admin.from('photo_uploads').insert({
        organization_id: profile.organization_id, uploaded_by: profile.id, site_id: meta.siteId,
        storage_path: result.objectKey, content_type: contentType, byte_size: result.byteSize,
        line_message_id: messageId, source: 'line', status: 'pending', batch_id: meta.batchId, photo_type: meta.photoType,
      })
      if (insertError) {
        // A committed row may exist even if the response failed. Leave the
        // verified object and reservation for manual reconciliation.
        const existing = await lookup()
        if (existing?.batch_id === meta.batchId && existing.storage_path === result.objectKey) return { ok: true, path: result.objectKey }
        return { ok: false, error: '收圖未確認，請管理員人工查核，不會自動補送。' }
      }
      return { ok: true, path: result.objectKey }
    }

    const ext = contentType.includes('png')
      ? 'png'
      : contentType.includes('webp')
        ? 'webp'
        : 'jpg'
    const path = `${profile.organization_id}/${profile.id}/${crypto.randomUUID()}.${ext}`

    const { error: uploadError } = await admin.storage.from('site-photos').upload(path, bytes, {
      contentType,
      upsert: false,
    })
    if (uploadError) {
      console.warn('[line-webhook] storage upload failed', uploadError.message)
      return { ok: false, error: '收圖失敗：無法存入雲端。' }
    }

    const { error: insertError } = await admin.from('photo_uploads').insert({
      organization_id: profile.organization_id,
      uploaded_by: profile.id,
      site_id: meta.siteId,
      storage_path: path,
      content_type: contentType,
      byte_size: bytes.byteLength,
      line_message_id: messageId,
      source: 'line',
      status: 'pending',
      batch_id: meta.batchId,
      photo_type: meta.photoType,
    })
    if (insertError) {
      // A retry may have succeeded concurrently, or a response may have been lost.
      // Never delete an object that has a committed metadata row.
      const existing = await lookup()
      if (existing?.storage_path !== path) {
        const { error: cleanupError } = await admin.storage.from('site-photos').remove([path])
        if (cleanupError) console.warn('[line-webhook] photo cleanup failed', cleanupError.message)
      }
      if (existing?.batch_id === meta.batchId) return { ok: true, path: existing.storage_path }
      return { ok: false, error: '收圖失敗：寫入資料庫失敗。草稿仍保留，可再傳一次。' }
    }
    return { ok: true, path }
  } catch (err) {
    console.warn('[line-webhook] image threw', String(err).slice(0, 200))
    return { ok: false, error: '收圖失敗：系統例外，請稍後再試。' }
  }
}
