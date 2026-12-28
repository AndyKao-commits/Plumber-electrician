import type { FlowType } from './types.ts'

export function isFlowIntent(v: string | null | undefined): v is FlowType {
  return (
    v === 'photo_upload' ||
    v === 'todos' ||
    v === 'attendance' ||
    v === 'purchase' ||
    v === 'location'
  )
}

export function flowTypeFromPostbackAction(action: string): FlowType | null {
  if (
    action === 'att_in' ||
    action === 'att_out' ||
    action === 'att_site' ||
    action === 'att_site_pick'
  ) {
    return 'attendance'
  }
  if (
    action === 'photo_start' ||
    action === 'photo_page' ||
    action === 'photo_site' ||
    action === 'photo_type' ||
    action === 'photo_done' ||
    action === 'photo_cancel'
  ) {
    return 'photo_upload'
  }
  if (
    action === 'cash_kind' ||
    action === 'cash_site' ||
    action === 'cash_misc' ||
    action === 'cash_loc_skip' ||
    action === 'cash_receipt_skip' ||
    action === 'cash_confirm'
  ) {
    return 'purchase'
  }
  if (
    action === 'loc_share' ||
    action === 'loc_site' ||
    action === 'loc_site_pick'
  ) {
    return 'location'
  }
  if (action === 'todo_done' || action === 'todo_view') return 'todos'
  return null
}

export function isVisitorPrefillPostback(data: string): boolean {
  const params = parsePostbackData(data)
  return params.a === 'visitor_prefill'
}

export function isRichMenuSwitchPostback(data: string): boolean {
  const params = parsePostbackData(data)
  return params.richmenu === 'admin_work' || params.richmenu === 'admin_manage'
}

export function parseMenuIntent(
  text: string,
): FlowType | 'cancel' | 'resume' | 'open_app' | null {
  const t = text.trim()
  if (!t) return null
  if (/^(取消操作|取消流程|取消)$/.test(t)) return 'cancel'
  if (/^(繼續操作|繼續)$/.test(t)) return 'resume'
  if (/進入工地|工程系統|工程管家主頁|^主頁$/.test(t)) return 'open_app'
  if (/^(上傳照片|傳送照片|傳照片|施工照片|上傳施工照片|施工照片上傳)$/.test(t)) return 'photo_upload'
  if (/待辦事項|我的待辦|^待辦$/.test(t)) return 'todos'
  if (/出勤打卡|上下班|上班打卡|下班打卡|切換工地/.test(t)) return 'attendance'
  if (/紀錄地點|記錄地點|到點打卡|足跡/.test(t)) return 'location'
  if (/^記帳$|支出|收款|採購申請|材料採購|^採購$|支出／收款|支出\/收款/.test(t))
    return 'purchase'
  return null
}

export function parsePostbackData(data: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of data.split('&')) {
    const [k, ...rest] = part.split('=')
    if (!k) continue
    out[decodeURIComponent(k)] = decodeURIComponent(rest.join('=') || '')
  }
  return out
}
