import type { DraftRow, LineMessage, Profile, Sb } from './types.ts'
import { finalizeDraft, touchDraft } from './draftStore.ts'
import { flexMenu, siteCarousel, textMsg } from './messages.ts'
import { formatTaipei, formatTaipeiTime, taipeiDateKey, taipeiDayEndIso } from './time.ts'
import { listSites } from './sites.ts'

// ----- Phase 2: attendance -----

export async function getOpenAttendance(
  admin: Sb,
  userId: string,
): Promise<{
  id: string
  clock_in_at: string
  site_id: string | null
  note: string | null
} | null> {
  const { data, error } = await admin
    .from('attendance')
    .select('id, clock_in_at, site_id, note')
    .eq('user_id', userId)
    .eq('status', 'clocked_in')
    .maybeSingle()
  if (error) {
    console.warn('[line-webhook] open attendance failed', error.message)
    return null
  }

  if (data && taipeiDateKey(data.clock_in_at) < taipeiDateKey(new Date().toISOString())) {
    const { error: closeError } = await admin
      .from('attendance')
      .update({
        status: 'clocked_out',
        clock_out_at: taipeiDayEndIso(data.clock_in_at),
        note: `${data.note ? `${data.note} ` : ''}[跨日自動下班]`,
      })
      .eq('id', data.id)
      .eq('user_id', userId)
      .eq('status', 'clocked_in')
    if (closeError) {
      console.warn('[line-webhook] attendance auto-close failed', closeError.message)
    }
    return null
  }
  return data
}

async function promptAttendanceMenu(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const open = await getOpenAttendance(admin, profile.id)
  await touchDraft(admin, draft.id, {
    current_step: 'menu',
    draft_payload: {
      ...draft.draft_payload,
      openShift: Boolean(open),
      selectingSite: false,
    },
  })

  if (open) {
    const siteLabel = open.site_id
      ? (await listSites(admin, profile.organization_id)).find((s) => s.id === open.site_id)
          ?.name || '未知工地'
      : '尚未登記工地'
    return [
      flexMenu({
        altText: '出勤打卡：上班中',
        profile,
        eyebrow: '出勤打卡',
        title: '目前上班中',
        body: `上班時間：${formatTaipei(open.clock_in_at)}\n目前工地：${siteLabel}\n切換工地會新增一筆到訪紀錄`,
        buttons: [
          { label: '下班打卡', data: 'a=att_out', style: 'primary' },
          { label: '切換工地', data: 'a=att_site', style: 'secondary' },
          { label: '取消', data: 'a=cancel', style: 'secondary' },
        ],
      }),
    ]
  }

  return [
    flexMenu({
      altText: '出勤打卡：未上班',
      profile,
      eyebrow: '出勤打卡',
      title: '目前未上班',
      body: '請選擇要進行的操作',
      buttons: [
        { label: '一鍵上班', data: 'a=att_in', style: 'primary' },
        { label: '取消', data: 'a=cancel', style: 'secondary' },
      ],
    }),
  ]
}

export async function handleAttendanceText(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  text: string,
): Promise<LineMessage[]> {
  if (/一鍵上班|上班/.test(text)) return clockInLine(admin, profile, draft)
  if (/下班/.test(text)) return clockOutLine(admin, profile, draft)
  if (/切換工地|補登工地/.test(text)) {
    return promptAttendanceSite(admin, profile, draft)
  }
  const num = Number(text)
  if (
    Number.isInteger(num) &&
    num >= 1 &&
    draft.current_step === 'select_site'
  ) {
    const sites = await listSites(admin, profile.organization_id)
    const site = sites[num - 1]
    if (site) return assignAttendanceSite(admin, profile, draft, site.id)
  }
  return promptAttendanceMenu(admin, profile, draft)
}

export async function clockInLine(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const open = await getOpenAttendance(admin, profile.id)
  if (open) {
    return [
      textMsg('你已在上班中，請先下班或切換工地。'),
      ...(await promptAttendanceMenu(admin, profile, draft)),
    ]
  }

  const now = new Date().toISOString()
  const { data, error } = await admin
    .from('attendance')
    .insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      status: 'clocked_in',
      clock_in_at: now,
    })
    .select('id, clock_in_at')
    .single()
  if (error) {
    console.warn('[line-webhook] clock in failed', error.message)
    return [textMsg('上班打卡失敗，請稍後再試。草稿仍保留。')]
  }

  // Clock-in itself finishes the draft — site pick is optional and must not block other LINE features.
  await finalizeDraft(admin, draft.id, 'completed')

  const timeLabel = formatTaipeiTime(String(data.clock_in_at))
  const sites = await listSites(admin, profile.organization_id)
  if (sites.length === 0) {
    return [
      textMsg(
        `上班打卡完成｜${timeLabel}\n目前沒有可選工地，可稍後到網站建立後再切換。`,
      ),
    ]
  }

  return [
    textMsg(
      `上班打卡完成｜${timeLabel}\n如要登記目前工地，請直接選擇：`,
    ),
    ...siteCarousel({
      altText: '選擇目前工地',
      profile,
      eyebrow: '出勤打卡',
      sites,
      actionPrefix: 'a=att_site_pick&id=',
    }),
  ]
}

export async function clockOutLine(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const open = await getOpenAttendance(admin, profile.id)
  if (!open) {
    await finalizeDraft(admin, draft.id, 'cancelled')
    return [textMsg('目前沒有進行中的班次。')]
  }

  const now = new Date().toISOString()
  const { error } = await admin
    .from('attendance')
    .update({ status: 'clocked_out', clock_out_at: now })
    .eq('id', open.id)
    .eq('user_id', profile.id)
  if (error) {
    console.warn('[line-webhook] clock out failed', error.message)
    return [textMsg('下班打卡失敗，請稍後再試。')]
  }

  await finalizeDraft(admin, draft.id, 'completed')
  return [
    flexMenu({
      altText: '下班打卡完成',
      profile,
      eyebrow: '出勤打卡',
      title: '下班打卡完成',
      body: `時間：${formatTaipei(now)}\n今天的出勤紀錄已保存。`,
    }),
  ]
}

export async function promptAttendanceSite(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const open = await getOpenAttendance(admin, profile.id)
  if (!open) {
    return [
      flexMenu({
        altText: '請先上班',
        profile,
        eyebrow: '出勤打卡',
        title: '請先上班',
        body: '選擇工地前需先完成上班打卡',
        buttons: [{ label: '回出勤選單', data: 'a=resume', style: 'primary' }],
      }),
    ]
  }

  const sites = await listSites(admin, profile.organization_id)
  await touchDraft(admin, draft.id, {
    current_step: 'select_site',
    draft_payload: { ...draft.draft_payload, openShift: true, selectingSite: true },
  })

  return siteCarousel({
    altText: '請選擇工地',
    profile,
    eyebrow: '切換工地',
    sites,
    actionPrefix: 'a=att_site_pick&id=',
    extraButtons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
  })
}

export async function assignAttendanceSite(
  admin: Sb,
  profile: Profile,
  draft: DraftRow | null,
  siteId: string,
): Promise<LineMessage[]> {
  const open = await getOpenAttendance(admin, profile.id)
  if (!open) return [textMsg('請先上班再選擇工地。')]

  const sites = await listSites(admin, profile.organization_id)
  const site = sites.find((s) => s.id === siteId)
  if (!site) {
    return [
      textMsg('找不到工地。'),
      ...(draft
        ? await promptAttendanceSite(admin, profile, draft)
        : siteCarousel({
            altText: '請選擇工地',
            eyebrow: '出勤打卡',
            sites,
            actionPrefix: 'a=att_site_pick&id=',
          })),
    ]
  }

  const now = new Date().toISOString()
  const { data, error } = await admin.rpc('assign_attendance_site_line_atomic', {
    p_user_id: profile.id,
    p_org_id: profile.organization_id,
    p_site_id: site.id,
    p_expected_attendance_id: open.id,
  })
  if (error || !data || data.id !== open.id || data.site_id !== site.id) {
    console.warn('[line-webhook] atomic assign site failed', error?.message)
    return [textMsg('工地與到訪紀錄未確認完成，請重新查詢後再操作。')]
  }

  if (draft) await finalizeDraft(admin, draft.id, 'completed')
  return [
    flexMenu({
      altText: `已登記工地：${site.name}`,
      profile,
      eyebrow: '出勤打卡',
      title: '已登記工地到訪',
      body: `工地：${site.name}\n時間：${formatTaipei(now)}\n（每次切換都會新增一筆到訪紀錄）`,
    }),
  ]
}
