import type { DraftRow, LineMessage, Profile, Sb } from './types.ts'
import { PHOTO_TYPE_LABELS } from './labels.ts'
import { appBaseUrl } from './navigation.ts'
import { countBatchPhotos } from './media.ts'
import { finalizeDraft, touchDraft } from './draftStore.ts'
import { flexMenu, textMsg } from './messages.ts'
import { taipeiDateKey } from './time.ts'

export async function photoSites(admin: Sb, profile: Profile): Promise<Array<{ id: string; name: string }>> {
  const { data: rows, error: siteError } = await admin.from('sites').select('id, name').eq('organization_id', profile.organization_id).in('status', ['active', 'pending_close', 'warranty']).order('updated_at', { ascending: false }).order('id')
  if (siteError) throw new Error('site lookup failed')
  let sites = (rows ?? []).map(s => ({ id: String(s.id), name: String(s.name) }))
  if (!['boss', 'owner', 'admin'].includes(profile.role || '') && !['owner', 'admin'].includes(profile.access_template || '')) {
    const { data: memberships, error } = await admin.from('site_members').select('site_id').eq('organization_id', profile.organization_id).eq('user_id', profile.id)
    if (error) throw new Error('site access lookup failed')
    const allowed = new Set((memberships ?? []).map(r => String(r.site_id)))
    if (allowed.size) sites = sites.filter(site => allowed.has(site.id))
    else {
      const { count, error: countError } = await admin.from('site_members').select('site_id', { count: 'exact', head: true }).eq('organization_id', profile.organization_id)
      if (countError || count === null) throw new Error('site access count failed')
      if (count > 0) sites = []
    }
  }
  const { data } = await admin.from('attendance').select('site_id, clock_in_at').eq('user_id', profile.id).eq('organization_id', profile.organization_id).eq('status', 'clocked_in').maybeSingle()
  const current = data && taipeiDateKey(data.clock_in_at) === taipeiDateKey(new Date().toISOString()) ? data.site_id : null
  if (!current) return sites
  const existing = sites.find((site) => site.id === current)
  if (existing) return [existing, ...sites.filter((site) => site.id !== current)]
  return sites
}

export async function promptSelectSite(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  requestedPage = 0,
): Promise<LineMessage[]> {
  const sites = await photoSites(admin, profile)
  if (sites.length === 0) {
    await finalizeDraft(admin, draft.id, 'cancelled')
    return [
      flexMenu({
        altText: '沒有可用工地',
        eyebrow: '上傳照片',
        title: '沒有可用工地',
        body: '請先到工程管家建立工地',
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }

  const page = Number.isSafeInteger(requestedPage) ? Math.max(0, Math.min(requestedPage, Math.ceil(sites.length / 8) - 1)) : 0
  const visible = sites.slice(page * 8, page * 8 + 8)
  await touchDraft(admin, draft.id, { current_step: 'select_site', draft_payload: { ...draft.draft_payload, photoSiteIds: visible.map(site => site.id) } })
  const cards: LineMessage[] = []
  for (let i = 0; i < visible.length; i += 4) {
    cards.push(flexMenu({
      altText: '上傳照片：請選擇工地', eyebrow: '上傳照片', title: '選擇工地',
      body: i === 0 ? '請點選工地名稱，或輸入清單編號。' : '其他工地',
      profile,
      buttons: visible.slice(i, i + 4).map((site, n) => ({ label: `${i+n+1}. ${site.name}`.slice(0, 20), data: `a=photo_site&id=${site.id}`, style: 'secondary' })),
    }))
  }
  cards.push(flexMenu({ altText: '工地清單分頁', eyebrow: '上傳照片', title: `第 ${page + 1} / ${Math.ceil(sites.length / 8)} 頁`, body: '可切換頁面或取消。', profile, buttons: [ ...(page > 0 ? [{ label: '上一頁', data: `a=photo_page&p=${page - 1}` }] : []), ...(page + 1 < Math.ceil(sites.length / 8) ? [{ label: '下一頁', data: `a=photo_page&p=${page + 1}` }] : []), { label: '取消', data: 'a=cancel', style: 'secondary' } ] }))
  return cards
}

export function promptSelectPhotoType(siteName: string, profile?: Profile): LineMessage[] {
  return [flexMenu({
    altText: '請選擇照片類型', eyebrow: '上傳照片', title: '選擇照片類型',
    body: `工地：${siteName}\n請選擇本批照片的類型。`, profile,
    buttons: Object.entries(PHOTO_TYPE_LABELS).slice(0, 4).map(([code, label]) => ({ label, data: `a=photo_type&t=${code}`, style: 'secondary' })),
  }), { ...textMsg('也可選擇尚未分類，或取消上傳。'), quickReply: { items: [
    { type: 'action', action: { type: 'postback', label: '尚未分類', data: 'a=photo_type&t=unclassified', displayText: '尚未分類' } },
    { type: 'action', action: { type: 'postback', label: '取消上傳', data: 'a=photo_cancel', displayText: '取消上傳' } },
  ] } }]
}

export async function selectPhotoSite(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  siteId: string,
): Promise<LineMessage[]> {
  if (draft.current_step !== 'select_site') return [textMsg('已選擇工地，請繼續目前的上傳流程。')]
  const sites = await photoSites(admin, profile)
  const site = sites.find((s) => s.id === siteId)
  if (!site) return [textMsg('找不到工地，請重新選擇。'), ...(await promptSelectSite(admin, profile, draft))]

  await touchDraft(admin, draft.id, {
    current_step: 'select_type',
    draft_payload: {
      ...draft.draft_payload,
      siteId: site.id,
      siteName: site.name,
    },
  })
  return promptSelectPhotoType(site.name, profile)
}

export async function selectPhotoType(
  admin: Sb,
  draft: DraftRow,
  typeCode: string,
): Promise<LineMessage[]> {
  if (draft.current_step !== 'select_type' || !draft.draft_payload?.siteId) return [textMsg('目前無法更換照片類型，請繼續上傳或取消後重新開始。')]
  if (!PHOTO_TYPE_LABELS[typeCode]) {
    return [textMsg('照片類型無效。'), ...promptSelectPhotoType(String(draft.draft_payload.siteName || '—'))]
  }
  const batchId = crypto.randomUUID()
  const payload = {
    ...draft.draft_payload,
    photoType: typeCode,
    batchId,
    photoCount: 0,
  }
  await touchDraft(admin, draft.id, {
    current_step: 'receiving',
    flow_status: 'collecting',
    draft_payload: payload,
  })
  return [
    flexMenu({
      altText: '請傳送照片',
      eyebrow: '上傳照片',
      title: '請傳送照片',
      body: `工地：${payload.siteName}\n類型：${PHOTO_TYPE_LABELS[typeCode]}\n請連續傳圖（可多張）`,
      buttons: [
        { label: '完成上傳', data: 'a=photo_done', style: 'primary' },
        { label: '取消上傳', data: 'a=photo_cancel', style: 'secondary' },
      ],
    }),
  ]
}

export async function completePhotoBatch(admin: Sb, draft: DraftRow): Promise<LineMessage[]> {
  const payload = draft.draft_payload || {}
  const batchId = String(payload.batchId ?? '')
  const expected = batchId ? await countBatchPhotos(admin, draft) : 0
  if (!batchId || expected <= 0) {
    return [
      flexMenu({
        altText: '尚未收到照片',
        eyebrow: '上傳照片',
        title: '尚未收到照片',
        body: '請先傳圖，或取消上傳',
        buttons: [
          { label: '取消上傳', data: 'a=photo_cancel', style: 'secondary' },
        ],
      }),
    ]
  }

  const { data: beforeRows, error: beforeError } = await admin
    .from('photo_uploads')
    .select('id, status')
    .eq('batch_id', batchId)
    .eq('organization_id', draft.organization_id)
    .eq('uploaded_by', draft.profile_id)
  if (beforeError) {
    console.warn('[line-webhook] list batch failed', beforeError.message)
    return [
      flexMenu({
        altText: '完成上傳失敗',
        eyebrow: '上傳照片',
        title: '讀取失敗',
        body: '草稿仍保留，請稍後再試完成上傳',
        buttons: [
          { label: '完成上傳', data: 'a=photo_done', style: 'primary' },
          { label: '取消上傳', data: 'a=photo_cancel', style: 'secondary' },
        ],
      }),
    ]
  }

  const pendingCount = (beforeRows ?? []).filter((r) => r.status === 'pending').length
  if (pendingCount > 0) {
    const { error } = await admin
      .from('photo_uploads')
      .update({ status: 'linked' })
      .eq('batch_id', batchId)
    .eq('organization_id', draft.organization_id)
    .eq('uploaded_by', draft.profile_id)
      .eq('status', 'pending')
    if (error) {
      console.warn('[line-webhook] complete batch failed', error.message)
      return [
        flexMenu({
          altText: '完成上傳失敗',
          eyebrow: '上傳照片',
          title: '寫入失敗',
          body: '草稿仍保留，請稍後再試完成上傳',
          buttons: [
            { label: '完成上傳', data: 'a=photo_done', style: 'primary' },
            { label: '取消上傳', data: 'a=photo_cancel', style: 'secondary' },
          ],
        }),
      ]
    }
  }

  const { data: afterRows, error: afterError } = await admin
    .from('photo_uploads')
    .select('id, status')
    .eq('batch_id', batchId)
    .eq('organization_id', draft.organization_id)
    .eq('uploaded_by', draft.profile_id)
  if (afterError) throw new Error('batch verification failed')
  const success = (afterRows ?? []).filter((r) => r.status === 'linked').length
  const stillPending = (afterRows ?? []).filter((r) => r.status === 'pending').length
  const receiveFailed = Number(payload.receiveFailed ?? 0)
  // expected = successfully received into DB; receiveFailed = download/upload failures
  const failed = Math.max(0, expected - success) + Math.max(0, receiveFailed)

  if (stillPending > 0) {
    return [
      flexMenu({
        altText: '部分照片尚未完成',
        eyebrow: '上傳照片',
        title: '部分尚未連結',
        body: `成功：${success} 張\n失敗：${failed} 張\n請再按一次完成上傳，或取消並重傳`,
        buttons: [
          { label: '完成上傳', data: 'a=photo_done', style: 'primary' },
          { label: '取消上傳', data: 'a=photo_cancel', style: 'secondary' },
        ],
      }),
    ]
  }

  await finalizeDraft(admin, draft.id, 'completed')
  const photosUri = `${appBaseUrl()}/photos`
  return [
    flexMenu({
      altText: '上傳完成',
      eyebrow: '上傳照片',
      title: '上傳完成',
      body: `成功：${success} 張\n失敗：${failed} 張\n工地：${payload.siteName}\n類型：${
        PHOTO_TYPE_LABELS[String(payload.photoType)] || payload.photoType
      }`,
      buttons: [{ label: '查看照片', uri: photosUri, style: 'primary' }],
    }),
  ]
}

export function photoTypeFromInput(input: string): string | null {
  const t = input.trim()
  if (PHOTO_TYPE_LABELS[t]) return t
  const entry = Object.entries(PHOTO_TYPE_LABELS).find(([, label]) => label === t)
  return entry ? entry[0] : null
}
