import { supabase } from './supabase'
import { runOnlineOperation } from './onlineOperation'

export type LineNotifyEvent =
  | 'purchase.pending'
  | 'purchase.approved'
  | 'purchase.rejected'
  | 'quote.published'
  | 'attendance.clock_in'
  | 'attendance.clock_out'
  | 'attendance.correction_pending'
  | 'attendance.correction_approved'
  | 'attendance.correction_rejected'
  | 'expense.returned'
  | 'expense.cancelled'
  | 'receipt.returned'
  | 'receipt.cancelled'
  | 'notice.created'

/**
 * Best-effort in-app fan-out only (DEC-007 reply-only).
 * Does NOT enqueue LINE push or invoke line-push — OA replies only when the user messages.
 * NEVER throws — callers must not await-fail the main transaction on notify errors.
 */
export async function safeNotify(input: {
  recipientIds: string[]
  eventType: LineNotifyEvent
  title: string
  detail?: string
  href?: string
  asTodo?: boolean
  alsoInApp?: boolean
}, parentGuard?: () => void): Promise<void> {
  try {
    if (!supabase) return
    const recipients = input.recipientIds.filter(Boolean)
    if (recipients.length === 0) return

    await runOnlineOperation(async assertConnected => {
    if (input.alsoInApp !== false) {
      assertConnected()
      const { error: noticeError } = await supabase!.rpc('create_org_notices', {
        p_recipient_ids: recipients,
        p_kind: input.asTodo === false ? 'notice' : 'todo',
        p_title: input.title,
        p_detail: input.detail ?? '',
        p_href: input.href ?? null,
        p_as_todo: input.asTodo !== false,
      })
      if (noticeError) {
        console.warn('[notify] in-app notice failed', noticeError.message)
      }
    }
    }, parentGuard)
    // LINE: reply-only via webhook. No proactive push / outbox enqueue.
  } catch (err) {
    console.warn('[notify] safeNotify swallowed error', err)
  }
}

export async function safeNotifyApprovers(input: {
  eventType: LineNotifyEvent
  title: string
  detail?: string
  href?: string
  asTodo?: boolean
}): Promise<void> {
  try {
    if (!supabase) return
    await runOnlineOperation(async assertConnected => {
    const { data, error } = await supabase!.rpc('list_approver_ids', {
      p_exclude_self: true,
    })
    if (error) {
      console.warn('[notify] list_approver_ids failed', error.message)
      return
    }
    assertConnected()
    const ids = (data as string[] | null) ?? []
    await safeNotify({
      recipientIds: ids,
      eventType: input.eventType,
      title: input.title,
      detail: input.detail,
      href: input.href,
      asTodo: input.asTodo,
    }, assertConnected)
    })
  } catch (err) {
    console.warn('[notify] safeNotifyApprovers swallowed error', err)
  }
}
