import type { DraftRow, FlowType, LineMessage, Profile, Sb } from './types.ts'
import { FLOW_LABELS } from './labels.ts'
import { deletePhotoBatch, refreshPhotoCount } from './media.ts'
import { finalizeDraft, getActiveDraft } from './draftStore.ts'
import { flexMenu, textMsg } from './messages.ts'
import { formatTaipei } from './time.ts'

const PAUSE_AFTER_MS = 30 * 60 * 1000

const EXPIRE_AFTER_MS = 24 * 60 * 60 * 1000

export function switchGuardMessages(draft: DraftRow, next: FlowType): LineMessage[] {
  const summary = summarizeDraft(draft)
  return [
    flexMenu({
      altText: '有尚未完成的操作',
      eyebrow: '切換功能',
      title: '有尚未完成的操作',
      body: `${FLOW_LABELS[draft.flow_type]}\n已填寫：${summary.filled}\n尚未完成：${summary.pending}`,
      buttons: [
        {
          label: `取消並${FLOW_LABELS[next]}`.slice(0, 20),
          data: `a=switch&to=${next}`,
          style: 'primary',
        },
        {
          label: `繼續${FLOW_LABELS[draft.flow_type]}`.slice(0, 20),
          data: 'a=resume',
          style: 'secondary',
        },
      ],
    }),
  ]
}

/**
 * Load active draft and apply passive timeout rules on next user action.
 */
export async function prepareActiveDraft(
  admin: Sb | null,
  profile: Profile,
): Promise<{
  draft: DraftRow | null
  age: 'fresh' | 'paused' | 'expired' | 'none'
  messages?: LineMessage[]
}> {
  if (!admin) return { draft: null, age: 'none' }
  const draft = await getActiveDraft(admin, profile.line_user_id || '')
  if (!draft) return { draft: null, age: 'none' }
  if (draft.profile_id !== profile.id || draft.organization_id !== profile.organization_id) throw new Error('draft ownership mismatch')

  const age = classifyAge(draft.last_activity_at)
  if (age !== 'expired' && draft.flow_type === 'photo_upload') await refreshPhotoCount(admin, draft)
  if (age === 'fresh') return { draft, age }

  if (age === 'expired') {
    const cleanup = await cleanupDraftMedia(admin, draft)
    if (!cleanup.ok) throw new Error('expired draft cleanup failed')
    const { data: expired, error: expireError } = await admin.rpc('expire_line_draft_atomic', {
      p_id: draft.id, p_org: draft.organization_id, p_profile: draft.profile_id, p_last_activity: draft.last_activity_at,
    })
    if (expireError || expired !== true) throw new Error('expired draft state changed or cleanup unconfirmed')
    const extra = ''
    return {
      draft: null,
      age: 'expired',
      messages: [
        textMsg(`原本未完成的操作已超過保留時間，草稿已清除。${extra}`),
      ],
    }
  }

  // paused band — do NOT bump last_activity_at (would reset the idle clock)
  if (draft.flow_status !== 'paused') {
    const { error } = await admin
      .from('line_flow_drafts')
      .update({
        flow_status: 'paused',
        paused_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', draft.id)
    if (error) throw new Error('draft pause failed')
    draft.flow_status = 'paused'
  }

  const summary = summarizeDraft(draft)
  return {
    draft,
    age: 'paused',
    messages: [
      flexMenu({
        altText: '暫停中的操作',
        eyebrow: '暫停提醒',
        title: '有暫停中的操作',
        body: `類型：${FLOW_LABELS[draft.flow_type]}\n工地：${
          draft.draft_payload?.siteName || '—'
        }\n已填寫：${summary.filled}\n最後操作：${formatTaipei(draft.last_activity_at)}`,
        buttons: [
          { label: '繼續操作', data: 'a=resume', style: 'primary' },
          { label: '取消並開始新功能', data: 'a=cancel', style: 'secondary' },
        ],
      }),
    ],
  }
}

function summarizeDraft(draft: DraftRow): { filled: string; pending: string } {
  const p = draft.draft_payload || {}
  if (draft.flow_type === 'attendance') {
    return {
      filled: p.openShift ? '上班中' : '選單',
      pending: p.selectingSite ? '選擇工地' : '完成打卡操作',
    }
  }
  if (draft.flow_type === 'purchase') {
    const filled: string[] = []
    const pending: string[] = []
    if (p.kind === 'expense') filled.push('支出')
    else if (p.kind === 'receipt') filled.push('收款')
    else pending.push('選擇支出或收款')
    if (p.siteName) filled.push('工地')
    else if (p.kind) pending.push('選擇工地')
    if (p.kind === 'expense') {
      if (p.item) filled.push('項目')
      else if (p.siteName) pending.push('填寫項目')
    } else if (p.kind === 'receipt' && p.sourceNote) {
      filled.push('來源')
    }
    if (p.amount != null) filled.push('金額')
    else if (p.kind === 'expense' ? p.item : p.siteName) pending.push('填寫金額')
    if (Number(p.receiptCount ?? 0) > 0) filled.push(`${p.receiptCount} 張收據`)
    if (p.amount != null) pending.push('確認送出')
    return {
      filled: filled.length ? filled.join('、') : '尚無',
      pending: pending.length ? pending.join('、') : '確認送出',
    }
  }
  if (draft.flow_type === 'location') {
    return {
      filled: draft.current_step === 'await_location' ? '等待分享位置' : '選方式',
      pending:
        draft.current_step === 'select_site'
          ? '選擇工地'
          : draft.current_step === 'await_location'
            ? '分享 LINE 位置'
            : '選擇分享位置或工地',
    }
  }
  if (draft.flow_type !== 'photo_upload') {
    return { filled: '進行中', pending: '完成操作' }
  }
  const filled: string[] = []
  const pending: string[] = []
  if (p.siteName) filled.push('工地')
  else pending.push('選擇工地')
  if (p.photoType) filled.push('照片類型')
  else if (p.siteName) pending.push('選擇照片類型')
  if (Number(p.photoCount ?? 0) > 0) filled.push(`${p.photoCount} 張照片`)
  else if (p.photoType) pending.push('傳送照片')
  if (p.step === 'receiving' || Number(p.photoCount ?? 0) > 0 || p.photoType) {
    pending.push('確認送出')
  }
  return {
    filled: filled.length ? filled.join('、') : '尚無',
    pending: pending.length ? pending.join('、') : '確認送出',
  }
}

export async function cleanupDraftMedia(
  admin: Sb,
  draft: DraftRow,
): Promise<{ ok: boolean; message?: string }> {
  const payload = draft.draft_payload || {}
  if (draft.flow_type === 'photo_upload') {
    const batchId = String(payload.batchId ?? '')
    if (!batchId) return { ok: true }
    const result = await deletePhotoBatch(admin, batchId, draft.organization_id, draft.profile_id)
    if (result.failed > 0 || result.error) {
      return {
        ok: false,
        message:
          result.error ||
          `尚有 ${result.failed} 張照片未能刪除，請再按「取消上傳」重試`,
      }
    }
    return { ok: true }
  }
  if (draft.flow_type === 'purchase') {
    const paths = Array.isArray(payload.receiptPaths) ? payload.receiptPaths.filter(Boolean) : []
    const batchId = String(payload.batchId ?? '')
    if (!batchId) return paths.length || payload.receiptPhotoPath
      ? { ok: false, message: '舊收據草稿缺少批次識別，請聯絡管理員確認，不會刪除附件' }
      : { ok: true }
    const result = await deletePhotoBatch(admin, batchId, draft.organization_id, draft.profile_id)
    if (result.failed || result.error) return { ok: false, message: result.error || '收據刪除尚未確認' }
    return { ok: true }
  }
  return { ok: true }
}

export async function cancelDraftWithCleanup(
  admin: Sb,
  draft: DraftRow,
): Promise<LineMessage[]> {
  const cleanup = await cleanupDraftMedia(admin, draft)
  if (!cleanup.ok) {
    return [
      flexMenu({
        altText: '取消未完成',
        eyebrow: FLOW_LABELS[draft.flow_type],
        title: '刪除未完成',
        body: cleanup.message || '部分資料未能清除，請再試一次取消',
        buttons: [
          {
            label: draft.flow_type === 'photo_upload' ? '再試取消上傳' : '再試取消',
            data:
              draft.flow_type === 'photo_upload' ? 'a=photo_cancel' : 'a=cancel',
            style: 'primary',
          },
          { label: '繼續操作', data: 'a=resume', style: 'secondary' },
        ],
      }),
    ]
  }
  await finalizeDraft(admin, draft.id, 'cancelled')
  if (draft.flow_type === 'photo_upload') {
    return [
      flexMenu({
        altText: '已取消並刪除照片',
        eyebrow: '上傳照片',
        title: '已取消並刪除照片',
        body: '此批次尚未完成的暫存照片已清除；已正式儲存的照片會保留。',
      }),
    ]
  }
  return [
    flexMenu({
      altText: '已取消目前操作',
      eyebrow: '操作取消',
      title: '已取消',
      body: '可再從圖文選單開始新功能',
    }),
  ]
}

function classifyAge(lastActivityAt: string): 'fresh' | 'paused' | 'expired' {
  const t = new Date(lastActivityAt).getTime()
  if (Number.isNaN(t)) return 'expired'
  const age = Date.now() - t
  if (age <= PAUSE_AFTER_MS) return 'fresh'
  if (age <= EXPIRE_AFTER_MS) return 'paused'
  return 'expired'
}
