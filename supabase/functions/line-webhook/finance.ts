import type { DraftRow, LineMessage, Profile, Sb } from './types.ts'
import { appBaseUrl } from './navigation.ts'
import { cancelDraftWithCleanup } from './draftLifecycle.ts'
import { flexMenu, siteCarousel, textMsg } from './messages.ts'
import { listSitesForProfile } from './sites.ts'
import { storeLineImage } from './media.ts'
import { touchDraft } from './draftStore.ts'

// ----- V1.0: field cash (expense / receipt) — flow_type remains "purchase" for menu/DB -----

function promptCashKind(): LineMessage[] {
  return [
    flexMenu({
      altText: '記帳',
      eyebrow: '記帳',
      title: '選擇回報類型',
      body: '寫入現場支出或收款回報（非舊採購單）。未達管理員設定門檻的小額支出可自動確認。',
      buttons: [
        { label: '支出回報', data: 'a=cash_kind&k=expense', style: 'primary' },
        { label: '收款回報', data: 'a=cash_kind&k=receipt', style: 'secondary' },
        { label: '取消', data: 'a=cancel', style: 'secondary' },
      ],
    }),
  ]
}

export async function selectCashKind(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  kind: string,
): Promise<LineMessage[]> {
  if (kind !== 'expense' && kind !== 'receipt') {
    return [textMsg('類型無效。'), ...promptCashKind()]
  }
  await touchDraft(admin, draft.id, {
    current_step: 'select_site',
    draft_payload: { kind, receiptPaths: [], receiptCount: 0 },
  })
  return promptCashSiteFor(admin, profile, {
    ...draft,
    current_step: 'select_site',
    draft_payload: { kind, receiptPaths: [], receiptCount: 0 },
  })
}

async function promptCashSiteFor(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const sites = await listSitesForProfile(admin, profile)
  const miscBtn = {
    label: '雜項（加油／餐飲等）',
    data: 'a=cash_misc',
    style: 'primary' as const,
  }
  if (sites.length === 0) {
    return [
      flexMenu({
        altText: '選擇歸屬',
        profile,
        eyebrow: '記帳',
        title: '沒有可選工地',
        body: '可改走雜項（加油、買飯、飲料、臨時支援），或請管理員在網站指派工地權限。',
        buttons: [
          miscBtn,
          { label: '取消', data: 'a=cancel', style: 'secondary' },
        ],
      }),
    ]
  }
  return siteCarousel({
    altText: '選擇工地或雜項',
    profile,
    eyebrow: '記帳',
    sites: sites.slice(0, 9),
    actionPrefix: 'a=cash_site&id=',
    extraButtons: [
      miscBtn,
      { label: '取消', data: 'a=cancel', style: 'secondary' },
    ],
  })
}

export async function selectCashMisc(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  void profile
  const kind = String(draft.draft_payload?.kind || '')
  const nextPayload = {
    ...draft.draft_payload,
    misc: true,
    siteId: null,
    siteName: '雜項（無工地）',
    locationText: null,
  }
  if (kind === 'expense') {
    await touchDraft(admin, draft.id, {
      current_step: 'enter_item',
      draft_payload: nextPayload,
    })
    return [
      flexMenu({
        altText: '請輸入雜項項目',
        eyebrow: '支出回報',
        title: '雜項：輸入項目',
        body: '例如：加油／買飯／飲料／臨時支援\n直接以文字回覆',
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }
  await touchDraft(admin, draft.id, {
    current_step: 'enter_location',
    draft_payload: nextPayload,
  })
  return promptCashLocation(draft, nextPayload)
}

function promptCashLocation(
  draft: DraftRow,
  payload?: Record<string, unknown>,
): LineMessage[] {
  const p = payload || draft.draft_payload || {}
  const kindLabel = p.kind === 'receipt' ? '收款回報' : '支出回報'
  return [
    flexMenu({
      altText: '請輸入地點（可跳過）',
      eyebrow: kindLabel,
      title: '雜項：地點（可選）',
      body: '可輸入地點文字（例如：中油忠孝站），或回覆「跳過」',
      buttons: [
        { label: '跳過', data: 'a=cash_loc_skip', style: 'primary' },
        { label: '取消', data: 'a=cancel', style: 'secondary' },
      ],
    }),
  ]
}

export async function skipCashLocation(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  void profile
  const payload = { ...(draft.draft_payload || {}), locationText: null }
  const kind = String(payload.kind || '')
  if (kind === 'expense') {
    await touchDraft(admin, draft.id, {
      current_step: 'enter_amount',
      draft_payload: payload,
    })
    return [
      flexMenu({
        altText: '請輸入金額',
        eyebrow: '支出回報',
        title: '請輸入金額',
        body: `項目：${payload.item || '—'}\n請以文字回覆數字（新台幣，例如 800）`,
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }
  await touchDraft(admin, draft.id, {
    current_step: 'enter_amount',
    draft_payload: payload,
  })
  return [
    flexMenu({
      altText: '請輸入收款金額',
      eyebrow: '收款回報',
      title: '請輸入金額',
      body: '可選：先傳來源說明文字；或直接輸入數字金額（例如 5000）',
      buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
    }),
  ]
}

export async function selectCashSite(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  siteId: string,
): Promise<LineMessage[]> {
  const sites = await listSitesForProfile(admin, profile)
  const site = sites.find((s) => s.id === siteId)
  if (!site) {
    return [
      textMsg('找不到工地或無權限。'),
      ...(await promptCashSiteFor(admin, profile, draft)),
    ]
  }
  const kind = String(draft.draft_payload?.kind || '')
  const nextPayload = {
    ...draft.draft_payload,
    misc: false,
    siteId: site.id,
    siteName: site.name,
    locationText: null,
  }
  if (kind === 'expense') {
    await touchDraft(admin, draft.id, {
      current_step: 'enter_item',
      draft_payload: nextPayload,
    })
    return [
      flexMenu({
        altText: '請輸入支出項目',
        eyebrow: '支出回報',
        title: '請輸入支出項目',
        body: `工地：${site.name}\n直接以文字回覆項目名稱（例如：五金材料）`,
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }
  await touchDraft(admin, draft.id, {
    current_step: 'enter_amount',
    draft_payload: nextPayload,
  })
  return [
    flexMenu({
      altText: '請輸入收款金額',
      eyebrow: '收款回報',
      title: '請輸入金額',
      body: `工地：${site.name}\n可選：先傳來源說明文字；或直接輸入數字金額（例如 5000）`,
      buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
    }),
  ]
}

export async function handlePurchaseText(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
  text: string,
): Promise<LineMessage[]> {
  const step = draft.current_step || 'select_kind'
  const payload = draft.draft_payload || {}

  if (step === 'select_kind' || step === 'select_mode') {
    if (/支出/.test(text)) return selectCashKind(admin, profile, draft, 'expense')
    if (/收款/.test(text)) return selectCashKind(admin, profile, draft, 'receipt')
    return promptCashKind()
  }

  if (step === 'select_site') {
    if (/雜項|加油|買飯|飲料|臨時支援|無工地/.test(text)) {
      return selectCashMisc(admin, profile, draft)
    }
    const num = Number(text)
    if (Number.isInteger(num) && num >= 1) {
      const sites = await listSitesForProfile(admin, profile)
      const site = sites[num - 1]
      if (site) return selectCashSite(admin, profile, draft, site.id)
    }
    return promptCashSiteFor(admin, profile, draft)
  }

  if (step === 'enter_item') {
    const item = text.trim()
    if (item.length < 2) {
      return [
        flexMenu({
          altText: '項目太短',
          eyebrow: '支出回報',
          title: '項目太短',
          body: '請再輸入一次（至少 2 字）',
          buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
        }),
      ]
    }
    const nextPayload = { ...payload, item }
    if (payload.misc) {
      await touchDraft(admin, draft.id, {
        current_step: 'enter_location',
        draft_payload: nextPayload,
      })
      return promptCashLocation(
        { ...draft, current_step: 'enter_location', draft_payload: nextPayload },
        nextPayload,
      )
    }
    await touchDraft(admin, draft.id, {
      current_step: 'enter_amount',
      draft_payload: nextPayload,
    })
    return [
      flexMenu({
        altText: '請輸入金額',
        eyebrow: '支出回報',
        title: '請輸入金額',
        body: `項目：${item}\n請以文字回覆數字（新台幣，例如 800）`,
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }

  if (step === 'enter_location') {
    if (/^(跳過|不用|無)$/.test(text.trim())) {
      return skipCashLocation(admin, profile, draft)
    }
    const locationText = text.trim()
    if (locationText.length < 1) return promptCashLocation(draft)
    const nextPayload = { ...payload, locationText }
    await touchDraft(admin, draft.id, {
      current_step: 'enter_amount',
      draft_payload: nextPayload,
    })
    if (payload.kind === 'expense') {
      return [
        flexMenu({
          altText: '請輸入金額',
          eyebrow: '支出回報',
          title: '請輸入金額',
          body: `項目：${payload.item || '—'}\n地點：${locationText}\n請以文字回覆數字（例如 800）`,
          buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
        }),
      ]
    }
    return [
      flexMenu({
        altText: '請輸入收款金額',
        eyebrow: '收款回報',
        title: '請輸入金額',
        body: `地點：${locationText}\n可選：先傳來源說明；或直接輸入數字（例如 5000）`,
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }

  if (step === 'enter_amount') {
    const asAmount = Number(String(text).replace(/[,，元$NTD\s]/gi, ''))
    if (Number.isFinite(asAmount) && asAmount > 0) {
      const amount = Math.round(asAmount * 100) / 100
      await touchDraft(admin, draft.id, {
        current_step: 'attach_receipt',
        draft_payload: { ...payload, amount },
      })
      return promptAttachReceipt({
        ...draft,
        current_step: 'attach_receipt',
        draft_payload: { ...payload, amount },
      })
    }
    if (payload.kind === 'receipt' && text.trim().length >= 1) {
      await touchDraft(admin, draft.id, {
        current_step: 'enter_amount',
        draft_payload: { ...payload, sourceNote: text.trim() },
      })
      return [
        flexMenu({
          altText: '請輸入收款金額',
          eyebrow: '收款回報',
          title: '請輸入金額',
          body: `來源：${text.trim()}\n請以文字回覆數字（例如 5000）`,
          buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
        }),
      ]
    }
    return [
      flexMenu({
        altText: '金額無效',
        eyebrow: '記帳',
        title: '金額無效',
        body: '請輸入大於 0 的數字（例如 800）',
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }

  if (step === 'attach_receipt') {
    if (/跳過|不用|無收據/.test(text)) return promptCashConfirm(admin, draft)
    if (/確認|送出|是/.test(text)) return submitFieldCash(admin, profile, draft)
    return promptAttachReceipt(draft)
  }

  if (step === 'confirm') {
    if (/確認|送出|是/.test(text)) return submitFieldCash(admin, profile, draft)
    if (/取消/.test(text)) {
      return cancelDraftWithCleanup(admin, draft)

    }
    return promptCashConfirm(admin, draft)
  }

  return resumePurchase(admin, profile, draft)
}

function promptAttachReceipt(draft: DraftRow): LineMessage[] {
  const p = draft.draft_payload || {}
  const count = Number(p.receiptCount ?? 0)
  return [
    flexMenu({
      altText: '上傳收據照片（可選）',
      eyebrow: p.kind === 'receipt' ? '收款回報' : '支出回報',
      title: '上傳收據／憑證（可選）',
      body: `金額：NT$${Number(p.amount || 0).toLocaleString()}\n已收：${count} 張\n可直接傳圖；或跳過後確認送出`,
      buttons: [
        { label: '跳過，去確認', data: 'a=cash_receipt_skip', style: 'primary' },
        { label: '取消', data: 'a=cancel', style: 'secondary' },
      ],
    }),
  ]
}

export async function handleCashReceiptImage(
  admin: Sb | null,
  lineToken: string,
  profile: Profile,
  draft: DraftRow,
  messageId: string,
): Promise<LineMessage[]> {
  const step = draft.current_step || ''
  const payload = draft.draft_payload || {}
  if (step !== 'attach_receipt' && step !== 'confirm') {
    return [
      textMsg('請先完成類型、工地與金額，再到「上傳收據」步驟再傳圖。'),
      ...(await resumePurchase(admin!, profile, draft)),
    ]
  }
  if (!payload.misc && !payload.siteId) {
    return [textMsg('缺少工地，請重新開始。')]
  }
  const batchId = String(payload.batchId || crypto.randomUUID())
  const result = await storeLineImage(admin, lineToken, profile, messageId, {
    siteId: payload.siteId ? String(payload.siteId) : null,
    photoType: 'unclassified',
    batchId,
  })
  if (!result.ok) return [textMsg(result.error)]

  const paths = Array.isArray(payload.receiptPaths)
    ? [...(payload.receiptPaths as string[])]
    : []
  paths.push(result.path)
  const count = paths.length
  await touchDraft(admin!, draft.id, {
    current_step: 'attach_receipt',
    draft_payload: {
      ...payload,
      batchId,
      receiptPaths: paths,
      receiptCount: count,
      receiptPhotoPath: paths[0] ?? null,
    },
  })
  return [
    flexMenu({
      altText: `已加入第 ${count} 張收據`,
      eyebrow: '記帳',
      title: `已加入第 ${count} 張收據`,
      body: '可繼續傳圖，或跳過／確認送出',
      buttons: [
        { label: '去確認送出', data: 'a=cash_receipt_skip', style: 'primary' },
        { label: '取消', data: 'a=cancel', style: 'secondary' },
      ],
    }),
  ]
}

export async function promptCashConfirm(
  admin: Sb,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const p = draft.draft_payload || {}
  await touchDraft(admin, draft.id, {
    current_step: 'confirm',
    draft_payload: p,
  })
  const kindLabel = p.kind === 'receipt' ? '收款' : '支出'
  const locLine = p.locationText ? `\n地點：${p.locationText}` : ''
  return [
    flexMenu({
      altText: `請確認${kindLabel}`,
      eyebrow: '記帳',
      title: `請確認${kindLabel}`,
      body: `類型：${kindLabel}\n歸屬：${p.siteName || '—'}${locLine}\n${
        p.kind === 'expense' ? `項目：${p.item || '—'}` : `來源：${p.sourceNote || '—'}`
      }\n金額：NT$${Number(p.amount || 0).toLocaleString()}\n收據：${
        Number(p.receiptCount ?? 0)
      } 張`,
      buttons: [
        { label: '確認送出', data: `a=cash_confirm&id=${draft.id}`, style: 'primary' },
        { label: '取消', data: 'a=cancel', style: 'secondary' },
      ],
    }),
  ]
}

async function resumePurchase(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const step = draft.current_step || 'select_kind'
  if (step === 'select_kind' || step === 'select_mode') return promptCashKind()
  if (step === 'select_site') return promptCashSiteFor(admin, profile, draft)
  if (step === 'enter_item') {
    return [
      flexMenu({
        altText: '請輸入支出項目',
        eyebrow: '支出回報',
        title: '請輸入支出項目',
        body: draft.draft_payload?.misc
          ? '例如：加油／買飯／飲料／臨時支援'
          : '直接以文字回覆項目名稱',
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }
  if (step === 'enter_location') return promptCashLocation(draft)
  if (step === 'enter_amount') {
    return [
      flexMenu({
        altText: '請輸入金額',
        eyebrow: '記帳',
        title: '請輸入金額',
        body: '直接以文字回覆數字（新台幣）',
        buttons: [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }
  if (step === 'attach_receipt') return promptAttachReceipt(draft)
  return promptCashConfirm(admin, draft)
}

export async function submitFieldCash(
  admin: Sb,
  profile: Profile,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const { data, error } = await admin.rpc('submit_line_cash_atomic', {
    p_draft_id: draft.id, p_org: profile.organization_id, p_user: profile.id, p_line_user_id: profile.line_user_id,
  })
  if (error || !data || !data.id || !['expense', 'receipt'].includes(data.kind)) {
    console.warn('[line-webhook] cash submission not confirmed', error?.code)
    return [textMsg('記帳結果尚未確認，請先查看收支紀錄，再確認原草稿；舊版未完成草稿請聯絡管理員。')]
  }
  const expensesUri = `${appBaseUrl()}/expenses`
  const isExpense = data.kind === 'expense'
  const needsReview = data.status === 'pending_review'
  return [
    flexMenu({
      altText: isExpense ? (needsReview ? '已送出支出（待審核）' : '已建立支出') : '已送出收款（待確認）',
      eyebrow: isExpense ? '支出回報' : '收款回報',
      title: isExpense ? (needsReview ? '已送出（待審核）' : '已建立（小額免審）') : '已送出（待管理員確認）',
      body: `${isExpense ? '「'+data.item+'」\n' : ''}金額 NT$${Number(data.amount).toLocaleString()}\n歸屬：${data.placeLabel}\n狀態：${data.status}`,
      buttons: [{ label: '查看收支', uri: expensesUri, style: 'primary' }],
    }),
  ]
}
