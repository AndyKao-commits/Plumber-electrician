import type { FlowType, LineEvent, LineMessage, Profile, Sb } from './types.ts'
import { PHOTO_TYPE_LABELS } from './labels.ts'
import { accountCommand, extractBindCode, findProfile, handleBind, handleVisitorText, isAccountCommand, requireProfile, syncRichMenuForProfile } from './accounts.ts'
import { appBaseUrl } from './navigation.ts'
import { assignAttendanceSite, clockInLine, clockOutLine, handleAttendanceText, promptAttendanceSite } from './attendance.ts'
import { cancelDraftWithCleanup, cleanupDraftMedia, prepareActiveDraft, switchGuardMessages } from './draftLifecycle.ts'
import { completePhotoBatch, photoSites, promptSelectSite, selectPhotoSite, selectPhotoType } from './photos.ts'
import { completeTodo, viewTodo } from './todos.ts'
import { countBatchPhotos, storeLineImage } from './media.ts'
import { createDraft, finalizeDraft, touchDraft } from './draftStore.ts'
import { flexMenu, textMsg } from './messages.ts'
import { flowTypeFromPostbackAction, isFlowIntent, isRichMenuSwitchPostback, isVisitorPrefillPostback, parseMenuIntent, parsePostbackData } from './protocol.ts'
import { handleCashReceiptImage, handlePurchaseText, promptCashConfirm, selectCashKind, selectCashMisc, selectCashSite, skipCashLocation, submitFieldCash } from './finance.ts'
import { handleLocationMessage, handleLocationText, handoffLocationToWeb, promptLocationSites, saveLocationBySite } from './locations.ts'
import { handlePhotoText, resumeDraft, startFlow } from './flows.ts'
import { handleSemanticText } from './semantic.ts'
import { viewQuoteOnLine } from './quotes.ts'

export async function handleEvent(
  admin: Sb | null,
  lineToken: string,
  event: LineEvent,
): Promise<LineMessage[]> {
  const lineUserId = String(event.source?.userId ?? '').trim()
  // Personal drafts and sensitive results must never be exposed in group chats.
  if (event.source?.type !== 'user' || !lineUserId) return []

  if (event.type === 'follow') {
    return [
      textMsg(
        '歡迎加入。\n可使用下方選單傳送報修、詢價或其他問題，我們確認後會直接透過 LINE 回覆您。',
      ),
    ]
  }

  if (event.type === 'postback') {
    const postbackData = String(event.postback?.data ?? '')
    if (isVisitorPrefillPostback(postbackData)) return []
    if (isRichMenuSwitchPostback(postbackData)) {
      const profile = await findProfile(admin, lineUserId)
      if (admin && profile) await syncRichMenuForProfile(admin, lineToken, profile, lineUserId)
      return []
    }
    return handlePostback(admin, lineToken, lineUserId, postbackData)
  }

  if (event.type !== 'message') return []

  const msgType = String(event.message?.type ?? '')
  const text = String(event.message?.text ?? '').trim()

  if (msgType === 'image') {
    return handleImageEvent(admin, lineToken, lineUserId, String(event.message?.id ?? ''), !event.source?.type || event.source.type === 'user')
  }

  if (msgType === 'location') {
    const profile = await findProfile(admin, lineUserId)
    if (!profile) return [textMsg('已收到您的訊息，我們確認後會直接透過 LINE 回覆您。')]
    return handleLocationMessage(admin, lineUserId, {
      title: String(event.message?.title ?? '').trim(),
      address: String(event.message?.address ?? '').trim(),
      latitude: Number(event.message?.latitude),
      longitude: Number(event.message?.longitude),
    })
  }

  if (msgType !== 'text') return []

  const privateChat = !event.source?.type || event.source.type === 'user'
  const bindCode = extractBindCode(text)
  if (!privateChat && (bindCode || isAccountCommand(text))) return []
  if (bindCode) {
    return [textMsg(await handleBind(admin, lineToken, bindCode, lineUserId))]
  }

  const profileLookup = await findProfile(admin, lineUserId)
  const accountReply = privateChat ? accountCommand(text, Boolean(profileLookup)) : null
  if (accountReply) return accountReply
  const visitorReply = privateChat ? handleVisitorText(text) : null
  if (visitorReply) return [textMsg(visitorReply)]
  if (!profileLookup) {
    return []
  }

  return handleTextCommand(admin, lineUserId, text, privateChat)
}

async function handleTextCommand(
  admin: Sb | null,
  lineUserId: string,
  text: string,
  privateChat: boolean,
  resolved?: Profile,
): Promise<LineMessage[]> {
  const intent = parseMenuIntent(text)
  if (intent === 'open_app') {
    return [
      flexMenu({
        altText: '開啟工程管家',
        eyebrow: '開啟網站',
        title: '工程管家',
        body: '查看出勤、收支與工地。',
        buttons: [{ label: '開啟', uri: appBaseUrl(), style: 'primary' }],
      }),
    ]
  }
  const profile = resolved ?? await requireProfile(admin, lineUserId)
  if ('error' in profile) {
    if (intent) return [textMsg(profile.error)]
    return []
  }

  const gate = await prepareActiveDraft(admin, profile)

  // Expired: clear notice, then allow starting a new intent in the same turn
  if (gate.age === 'expired') {
    const notice = gate.messages ?? [
      textMsg('原本未完成的操作已超過保留時間，草稿已清除。'),
    ]
    if (isFlowIntent(intent)) {
      return [...notice, ...(await startFlow(admin, profile, intent))]
    }
    return notice
  }

  // Paused: same feature → resume prompt path; other feature → switch guard
  if (gate.age === 'paused' && gate.draft) {
    if (intent === 'cancel') {
      return cancelDraftWithCleanup(admin, gate.draft)
    }
    if (intent === 'resume' || intent === gate.draft.flow_type) {
      return resumeDraft(admin, profile, gate.draft)
    }
    if (isFlowIntent(intent)) {
      return switchGuardMessages(gate.draft, intent)
    }
    return gate.messages ?? []
  }

  if (intent === 'cancel') {
    if (!gate.draft) {
      return [
        flexMenu({
          altText: '沒有進行中的操作',
          eyebrow: '操作取消',
          title: '沒有進行中的操作',
          body: '可從圖文選單開始功能',
        }),
      ]
    }
    return cancelDraftWithCleanup(admin, gate.draft)
  }

  if (intent === 'resume') {
    if (!gate.draft) return [textMsg('目前沒有可繼續的操作。')]
    return resumeDraft(admin, profile, gate.draft)
  }

  // A free sentence is interpreted only when no existing LINE draft needs its text.
  // The parser never writes business data; every write opens an authenticated form.
  if (!resolved && privateChat && !gate.draft && !['上傳照片', '出勤打卡', '紀錄地點', '記帳', '待辦事項'].includes(text)) {
    const semantic = await handleSemanticText(admin, profile, text)
    if (semantic) return semantic
  }

  if (isFlowIntent(intent)) {
    if (gate.draft && gate.draft.flow_type !== intent) {
      return switchGuardMessages(gate.draft, intent)
    }
    if (gate.draft && gate.draft.flow_type === intent) {
      return resumeDraft(admin, profile, gate.draft)
    }
    return startFlow(admin, profile, intent)
  }

  // In-flow free text
  if (gate.draft?.flow_type === 'photo_upload') {
    return handlePhotoText(admin, profile, gate.draft, text)
  }
  if (gate.draft?.flow_type === 'attendance') {
    return handleAttendanceText(admin, profile, gate.draft, text)
  }
  if (gate.draft?.flow_type === 'purchase') {
    return handlePurchaseText(admin, profile, gate.draft, text)
  }
  if (gate.draft?.flow_type === 'location') {
    return handleLocationText(admin, profile, gate.draft, text)
  }

  // Silent for unrelated chatter (rich menu handles entry)
  return []
}

async function handlePostback(
  admin: Sb | null,
  lineToken: string,
  lineUserId: string,
  data: string,
  resolved?: Profile,
): Promise<LineMessage[]> {
  const params = parsePostbackData(data)
  const action = params.a || ''
  const profile = resolved ?? await requireProfile(admin, lineUserId)
  if ('error' in profile) return [textMsg(profile.error)]

  const gate = await prepareActiveDraft(admin, profile)
  if (
    gate.messages &&
    (gate.age === 'expired' || gate.age === 'paused') &&
    action !== 'resume' &&
    action !== 'cancel' &&
    action !== 'switch' &&
    action !== 'photo_cancel'
  ) {
    return gate.messages
  }

  if (action === 'cancel') {
    if (!gate.draft) {
      return [
        flexMenu({
          altText: '沒有進行中的操作',
          eyebrow: '操作取消',
          title: '沒有進行中的操作',
          body: '可從圖文選單開始功能',
        }),
      ]
    }
    return cancelDraftWithCleanup(admin, gate.draft)
  }

  if (action === 'resume') {
    if (!gate.draft) return [textMsg('目前沒有可繼續的操作。')]
    if (gate.draft.flow_status === 'paused') {
      await touchDraft(admin, gate.draft.id, {
        flow_status: 'collecting',
        paused_at: null,
        expires_at: null,
      })
      gate.draft.flow_status = 'collecting'
    }
    return resumeDraft(admin, profile, gate.draft)
  }

  if (action === 'switch') {
    const to = params.to as FlowType
    if (!isFlowIntent(to)) {
      return [textMsg('無法辨識要切換的功能。')]
    }
    if (gate.draft) {
      const cleanup = await cleanupDraftMedia(admin, gate.draft)
      if (!cleanup.ok) {
        return [
          flexMenu({
            altText: '切換前請先清除',
            eyebrow: '切換功能',
            title: '尚有資料未清除',
            body: cleanup.message || '請先成功取消目前操作再切換',
            buttons: [
              { label: '再試取消', data: 'a=cancel', style: 'primary' },
              { label: '繼續目前操作', data: 'a=resume', style: 'secondary' },
            ],
          }),
        ]
      }
      await finalizeDraft(admin, gate.draft.id, 'cancelled')
    }
    return startFlow(admin, profile, to)
  }

  // Consistent unfinished-flow guard for feature postbacks
  const targetFlow = flowTypeFromPostbackAction(action)
  if (
    targetFlow &&
    gate.draft &&
    gate.draft.flow_type !== targetFlow &&
    action !== 'todo_done' &&
    action !== 'todo_view'
  ) {
    return switchGuardMessages(gate.draft, targetFlow)
  }
  // Todos are one-shot; if another draft is open, ask before interrupting
  if (
    (action === 'todo_done' || action === 'todo_view') &&
    gate.draft &&
    gate.draft.flow_type !== 'todos'
  ) {
    return switchGuardMessages(gate.draft, 'todos')
  }

  if (action === 'att_in') {
    const draft =
      gate.draft?.flow_type === 'attendance'
        ? gate.draft
        : await createDraft(admin, profile, 'attendance', 'menu', {})
    return clockInLine(admin, profile, draft)
  }

  if (action === 'att_out') {
    const draft =
      gate.draft?.flow_type === 'attendance'
        ? gate.draft
        : await createDraft(admin, profile, 'attendance', 'menu', {})
    return clockOutLine(admin, profile, draft)
  }

  if (action === 'att_site') {
    const draft =
      gate.draft?.flow_type === 'attendance'
        ? gate.draft
        : await createDraft(admin, profile, 'attendance', 'select_site', {})
    return promptAttendanceSite(admin, profile, draft)
  }

  if (action === 'att_site_pick') {
    // Site pick works even without an open attendance draft (after clock-in carousel).
    const draft =
      gate.draft?.flow_type === 'attendance' ? gate.draft : null
    return assignAttendanceSite(admin, profile, draft, params.id || '')
  }

  if (action === 'loc_share') {
    const draft =
      gate.draft?.flow_type === 'location'
        ? gate.draft
        : await createDraft(admin, profile, 'location', 'await_location', {})
    return handoffLocationToWeb(admin, draft)
  }

  if (action === 'loc_site') {
    const draft =
      gate.draft?.flow_type === 'location'
        ? gate.draft
        : await createDraft(admin, profile, 'location', 'select_site', {})
    return promptLocationSites(admin, profile, draft)
  }

  if (action === 'loc_site_pick') {
    if (!gate.draft || gate.draft.flow_type !== 'location') {
      return [textMsg('請先點「紀錄地點」。')]
    }
    return saveLocationBySite(admin, profile, gate.draft, params.id || '')
  }

  if (action === 'photo_cancel') {
    if (!gate.draft || gate.draft.flow_type !== 'photo_upload') {
      return [textMsg('目前沒有進行中的上傳照片流程。')]
    }
    return cancelDraftWithCleanup(admin, gate.draft)
  }

  if (action === 'cash_kind') {
    if (!gate.draft || gate.draft.flow_type !== 'purchase') {
      return [textMsg('請先點「記帳」。')]
    }
    return selectCashKind(admin, profile, gate.draft, params.k || '')
  }

  if (action === 'cash_site') {
    if (!gate.draft || gate.draft.flow_type !== 'purchase') {
      return [textMsg('請先點「記帳」。')]
    }
    return selectCashSite(admin, profile, gate.draft, params.id || '')
  }

  if (action === 'cash_misc') {
    if (!gate.draft || gate.draft.flow_type !== 'purchase') {
      return [textMsg('請先點「記帳」。')]
    }
    return selectCashMisc(admin, profile, gate.draft)
  }

  if (action === 'cash_loc_skip') {
    if (!gate.draft || gate.draft.flow_type !== 'purchase') {
      return [textMsg('請先點「記帳」。')]
    }
    return skipCashLocation(admin, profile, gate.draft)
  }

  if (action === 'cash_receipt_skip') {
    if (!gate.draft || gate.draft.flow_type !== 'purchase') {
      return [textMsg('請先點「記帳」。')]
    }
    return promptCashConfirm(admin, gate.draft)
  }

  if (action === 'cash_confirm') {
    if (!gate.draft || gate.draft.flow_type !== 'purchase') {
      return [textMsg('請先點「記帳」。')]
    }
    if (params.id !== gate.draft.id) return [textMsg('確認按鈕已失效，請重新開啟目前草稿確認。')]
    return submitFieldCash(admin, profile, gate.draft)
  }

  // Legacy postback aliases from older rich menus
  if (action === 'pur_mode' || action === 'pur_site' || action === 'pur_site_skip' || action === 'pur_confirm') {
    return [textMsg('採購申請已改為「記帳」。請從圖文選單重新開始。')]
  }

  if (action === 'photo_start') {
    if (gate.draft?.flow_type === 'photo_upload') return resumeDraft(admin, profile, gate.draft)
    return startFlow(admin, profile, 'photo_upload')
  }

  if (action === 'photo_page') {
    if (!gate.draft || gate.draft.flow_type !== 'photo_upload' || gate.draft.current_step !== 'select_site') return [textMsg('請先開始選擇工地。')]
    return promptSelectSite(admin, profile, gate.draft, Number(params.p || 0))
  }

  if (action === 'photo_site') {
    if (!gate.draft || gate.draft.flow_type !== 'photo_upload') {
      return [textMsg('目前沒有進行中的上傳照片流程。請先點「上傳照片」。')]
    }
    return selectPhotoSite(admin, profile, gate.draft, params.id || '')
  }

  if (action === 'photo_type') {
    if (!gate.draft || gate.draft.flow_type !== 'photo_upload') {
      return [textMsg('目前沒有進行中的上傳照片流程。')]
    }
    return selectPhotoType(admin, gate.draft, params.t || '')
  }

  if (action === 'photo_done') {
    if (!gate.draft || gate.draft.flow_type !== 'photo_upload') {
      return [textMsg('目前沒有進行中的上傳照片流程。')]
    }
    return completePhotoBatch(admin, gate.draft)
  }

  if (action === 'todo_done') {
    return completeTodo(admin, profile, params.id || '')
  }

  if (action === 'todo_view') {
    return viewTodo(admin, profile, params.id || '')
  }

  if (action === 'quote_view') {
    return viewQuoteOnLine(admin, profile, params.id || '')
  }

  void lineToken
  return [textMsg('無法處理此操作。')]
}

async function handleImageEvent(
  admin: Sb | null,
  lineToken: string,
  lineUserId: string,
  messageId: string,
  privateChat: boolean,
  resolved?: Profile,
): Promise<LineMessage[]> {
  if (!admin || !lineUserId) return []
  const profile = resolved ?? await findProfile(admin, lineUserId)
  if (!profile) return privateChat ? [textMsg('已收到您的照片，我們確認後會直接透過 LINE 回覆您。')] : []

  const gate = await prepareActiveDraft(admin, profile)
  if (gate.messages && (gate.age === 'paused' || gate.age === 'expired')) {
    return gate.messages
  }

  if (gate.draft?.flow_type === 'purchase') {
    return handleCashReceiptImage(
      admin,
      lineToken,
      profile,
      gate.draft,
      messageId,
    )
  }

  if (!gate.draft || gate.draft.flow_type !== 'photo_upload') {
    return [
      textMsg(
        '請先從圖文選單點「上傳照片」，選擇工地與類型後再傳圖。\n（直接傳圖不會自動開始新流程，以免覆蓋其他未完成操作。）',
      ),
    ]
  }

  const payload = gate.draft.draft_payload || {}
  if (!payload.siteId || !payload.photoType || !payload.batchId) {
    return [
      textMsg('請先完成工地與照片類型選擇，再傳送照片。'),
      ...(await resumeDraft(admin, profile, gate.draft)),
    ]
  }

  const allowedSites = await photoSites(admin, profile)
  if (!allowedSites.some(site => site.id === String(payload.siteId))) return [textMsg('此工地已停用或無存取權限，請取消後重新選擇。')]
  const result = await storeLineImage(admin, lineToken, profile, messageId, {
    siteId: String(payload.siteId),
    photoType: String(payload.photoType),
    batchId: String(payload.batchId),
  })

  if (!result.ok) {
    const failed = Number(payload.receiveFailed ?? 0) + 1
    await touchDraft(admin, gate.draft.id, {
      current_step: 'receiving',
      draft_payload: { ...payload, receiveFailed: failed },
    })
    return [
      textMsg(`${result.error}\n（目前收圖失敗累計 ${failed} 張；可再傳圖或按取消上傳）`),
    ]
  }

  const count = await countBatchPhotos(admin, gate.draft)
  await touchDraft(admin, gate.draft.id, {})

  return [
    { ...textMsg(`已收到 ${count} 張照片｜${payload.siteName || '工地'}｜${PHOTO_TYPE_LABELS[String(payload.photoType)] || payload.photoType}`),
      quickReply: { items: [
        { type: 'action', action: { type: 'postback', label: '完成上傳', data: 'a=photo_done', displayText: '完成上傳' } },
        { type: 'action', action: { type: 'postback', label: '取消上傳', data: 'a=photo_cancel', displayText: '取消上傳' } },
      ] } },
  ]
}

// Used only after the candidate router proves the canonical LINE context.
// Keep production dispatch unchanged. The native acceptance scope excludes
// account binding, semantic rules, unverified LIFF and legacy cash/location.
export async function handleResolvedNativeEvent(admin: Sb, token: string, event: LineEvent, profile: Profile): Promise<LineMessage[]> {
  const lineUserId=event.source?.userId
  if(event.source?.type!=='user'||!lineUserId||profile.line_user_id!==lineUserId) return []
  if(event.type==='postback') return handlePostback(admin,token,lineUserId,event.postback?.data??'',profile)
  if(event.type!=='message') return []
  if(event.message?.type==='image') return handleImageEvent(admin,token,lineUserId,event.message.id??'',true,profile)
  if(event.message?.type==='text') return handleTextCommand(admin,lineUserId,(event.message.text??'').trim(),true,profile)
  return []
}
