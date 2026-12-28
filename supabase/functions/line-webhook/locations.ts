import type { DraftRow, LineMessage, Profile, Sb } from './types.ts'
import { createDraft, finalizeDraft, touchDraft } from './draftStore.ts'
import { flexMenu, siteCarousel, textMsg } from './messages.ts'
import { formatTaipei } from './time.ts'
import { getOpenAttendance } from './attendance.ts'
import { handoffLocationToLiff } from './navigation.ts'
import { listSites } from './sites.ts'
import { prepareActiveDraft, switchGuardMessages } from './draftLifecycle.ts'
import { requireProfile } from './accounts.ts'

/** Close LINE draft and send URI to LIFF GPS page (no further LINE confirm). */
export async function handoffLocationToWeb(
  admin: Sb,
  draft: DraftRow,
): Promise<LineMessage[]> {
  await finalizeDraft(admin, draft.id, 'completed')
  return handoffLocationToLiff()
}

async function promptLocationMethod(_draft: DraftRow): Promise<LineMessage[]> {
  return [
    flexMenu({
      altText: '要如何紀錄目前位置？',
      eyebrow: '紀錄地點',
      title: '要如何紀錄目前位置？',
      body: '外面跑動時可隨手留下足跡；不會自動上下班。選「分享目前位置」後，到網站允許定位即可。',
      buttons: [
        { label: '分享目前位置', data: 'a=loc_share', style: 'primary' },
        { label: '選擇工地', data: 'a=loc_site', style: 'secondary' },
        { label: '取消', data: 'a=cancel', style: 'secondary' },
      ],
    }),
  ]
}

export async function handleLocationText(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  text: string,
): Promise<LineMessage[]> {
  if (/分享|目前位置|定位/.test(text)) {
    return handoffLocationToWeb(admin, draft)
  }
  if (/選擇工地|工地/.test(text)) {
    return promptLocationSites(admin, profile, draft)
  }
  if (/取消/.test(text)) {
    await finalizeDraft(admin, draft.id, 'cancelled')
    return [textMsg('已取消地點紀錄。')]
  }
  return promptLocationMethod(draft)
}

export async function handleLocationMessage(
  admin: Sb | null,
  lineUserId: string,
  loc: {
    title: string
    address: string
    latitude: number
    longitude: number
  },
): Promise<LineMessage[]> {
  const profile = await requireProfile(admin, lineUserId)
  if ('error' in profile) return [textMsg(profile.error)]
  if (!admin) return [textMsg('伺服器尚未設定資料庫。')]

  const gate = await prepareActiveDraft(admin, profile)
  if (gate.messages && (gate.age === 'paused' || gate.age === 'expired')) {
    return gate.messages
  }
  if (gate.draft && gate.draft.flow_type !== 'location') {
    return switchGuardMessages(gate.draft, 'location')
  }
  let draft = gate.draft
  if (!draft || draft.flow_type !== 'location') {
    draft = await createDraft(admin, profile, 'location', 'await_location', {})
  }

  if (
    !Number.isFinite(loc.latitude) ||
    !Number.isFinite(loc.longitude)
  ) {
    return [
      textMsg('讀不到有效座標，請改選工地或再分享一次位置。'),
      ...(await promptLocationMethod(draft)),
    ]
  }

  const open = await getOpenAttendance(admin, profile.id)
  const label = loc.title || loc.address || '目前位置'
  const now = new Date().toISOString()
  const { error } = await admin.from('location_checkins').insert({
    organization_id: profile.organization_id,
    user_id: profile.id,
    recorded_at: now,
    source: 'line_location',
    site_id: null,
    label,
    address: loc.address || null,
    latitude: loc.latitude,
    longitude: loc.longitude,
    attendance_id: open?.id ?? null,
  })
  if (error) {
    console.warn('[line-webhook] location insert failed', error.message)
    return [textMsg('地點紀錄失敗，請稍後再試。')]
  }

  await finalizeDraft(admin, draft.id, 'completed')
  return [
    flexMenu({
      altText: '地點紀錄完成',
      eyebrow: '紀錄地點',
      title: '地點紀錄完成',
      body: `時間：${formatTaipei(now)}\n位置／工地：${label}`,
    }),
  ]
}

export async function promptLocationSites(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const sites = await listSites(admin, profile.organization_id)
  await touchDraft(admin, draft.id, {
    current_step: 'select_site',
    draft_payload: { ...(draft.draft_payload || {}) },
  })
  if (sites.length === 0) {
    return [
      flexMenu({
        altText: '沒有可用工地',
        eyebrow: '紀錄地點',
        title: '沒有可用工地',
        body: '請改用「分享目前位置」，或先到網站建立工地。',
        buttons: [
          { label: '分享目前位置', data: 'a=loc_share', style: 'primary' },
          { label: '取消', data: 'a=cancel', style: 'secondary' },
        ],
      }),
    ]
  }
  return siteCarousel({
    altText: '請選擇工地',
    eyebrow: '紀錄地點',
    sites,
    actionPrefix: 'a=loc_site_pick&id=',
    extraButtons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
  })
}

export async function saveLocationBySite(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  siteId: string,
): Promise<LineMessage[]> {
  const sites = await listSites(admin, profile.organization_id)
  const site = sites.find((s) => s.id === siteId)
  if (!site) return [textMsg('找不到該工地，請重新選擇。')]

  const open = await getOpenAttendance(admin, profile.id)
  const now = new Date().toISOString()
  const { error } = await admin.from('location_checkins').insert({
    organization_id: profile.organization_id,
    user_id: profile.id,
    recorded_at: now,
    source: 'line_site',
    site_id: site.id,
    label: site.name,
    address: null,
    latitude: null,
    longitude: null,
    attendance_id: open?.id ?? null,
  })
  if (error) {
    console.warn('[line-webhook] location site insert failed', error.message)
    return [textMsg('地點紀錄失敗，請稍後再試。')]
  }

  await finalizeDraft(admin, draft.id, 'completed')
  return [
    flexMenu({
      altText: '地點紀錄完成',
      eyebrow: '紀錄地點',
      title: '地點紀錄完成',
      body: `時間：${formatTaipei(now)}\n位置／工地：${site.name}`,
    }),
  ]
}
