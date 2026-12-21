import type { DraftRow, FlowType, LineMessage, Profile, Sb } from './types.ts'
import { PHOTO_TYPE_LABELS } from './labels.ts'
import { buildTodosMessages } from './todos.ts'
import { cancelDraftWithCleanup } from './draftLifecycle.ts'
import { completePhotoBatch, photoTypeFromInput, promptSelectPhotoType, promptSelectSite, selectPhotoSite, selectPhotoType } from './photos.ts'
import { countBatchPhotos } from './media.ts'
import { createDraft, finalizeDraft, touchDraft } from './draftStore.ts'
import { flexMenu } from './messages.ts'
import { handoffAttendanceToLiff, handoffExpenseToLiff, handoffLocationToLiff } from './navigation.ts'

export async function startFlow(
  admin: Sb,
  profile: Profile,
  flowType: FlowType,
): Promise<LineMessage[]> {
  if (flowType === 'todos') {
    const draft = await createDraft(admin, profile, 'todos', 'listing', {})
    const msgs = await buildTodosMessages(admin, profile)
    await finalizeDraft(admin, draft.id, 'completed')
    return msgs
  }

  if (flowType === 'attendance') {
    return handoffAttendanceToLiff()
  }

  if (flowType === 'purchase') {
    return handoffExpenseToLiff()
  }

  if (flowType === 'location') {
    return handoffLocationToLiff()
  }

  const draft = await createDraft(admin, profile, 'photo_upload', 'select_site', {})
  return promptSelectSite(admin, profile, draft)
}

export async function resumeDraft(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  await touchDraft(admin, draft.id, {
    flow_status: draft.flow_status === 'paused' ? 'collecting' : draft.flow_status,
    paused_at: null,
  })

  if (draft.flow_type === 'todos') {
    const msgs = await buildTodosMessages(admin, profile)
    await finalizeDraft(admin, draft.id, 'completed')
    return msgs
  }

  if (draft.flow_type === 'attendance') {
    await finalizeDraft(admin, draft.id, 'cancelled')
    return handoffAttendanceToLiff()
  }

  if (draft.flow_type === 'purchase') {
    await finalizeDraft(admin, draft.id, 'cancelled')
    return handoffExpenseToLiff()
  }

  if (draft.flow_type === 'location') {
    await finalizeDraft(admin, draft.id, 'cancelled')
    return handoffLocationToLiff()
  }

  const step = draft.current_step || 'select_site'
  const payload = draft.draft_payload || {}
  if (step === 'select_site' || !payload.siteId) {
    return promptSelectSite(admin, profile, draft)
  }
  if (step === 'select_type' || !payload.photoType) {
    return promptSelectPhotoType(String(payload.siteName || '—'), profile)
  }
  return [
    flexMenu({
      altText: '繼續上傳照片',
      eyebrow: '上傳照片',
      title: '繼續上傳',
      body: `工地：${payload.siteName || '—'}\n類型：${
        PHOTO_TYPE_LABELS[String(payload.photoType)] || payload.photoType
      }\n已收：${await countBatchPhotos(admin, draft)} 張\n請直接傳圖`,
      buttons: [
        { label: '完成上傳', data: 'a=photo_done', style: 'primary' },
        { label: '取消上傳', data: 'a=photo_cancel', style: 'secondary' },
      ],
    }),
  ]
}

export async function handlePhotoText(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  text: string,
): Promise<LineMessage[]> {
  if (/^(完成上傳|完成)$/.test(text)) return completePhotoBatch(admin, draft)
  if (/^(取消上傳|取消)$/.test(text)) {
    return cancelDraftWithCleanup(admin, draft)
  }
  if (/^(繼續上傳|繼續)$/.test(text)) return resumeDraft(admin, profile, draft)

  const type = photoTypeFromInput(text)
  if (type && draft.current_step === 'select_type') {
    return selectPhotoType(admin, draft, type)
  }

  // Numeric site selection 1-N
  const num = Number(text)
  if (Number.isInteger(num) && num >= 1 && draft.current_step === 'select_site') {
    const ids = draft.draft_payload?.photoSiteIds
    const id = Array.isArray(ids) ? ids[num - 1] : undefined
    if (typeof id === 'string') return selectPhotoSite(admin, profile, draft, id)
  }

  return []
}
