import type { IntentId, SemanticStatus } from './nlpEngine'

export const NLP_INTENT_LABELS: Record<IntentId, string> = {
  'attendance.clock_in': '上班打卡',
  'attendance.clock_out': '下班打卡',
  'expense.create': '新增支出',
  'expense.advance': '登記員工代墊',
  'receipt.create': '登記收款',
  'todo.create': '新增待辦',
  'todo.query': '查詢待辦',
  'site.query': '查詢工程案件',
  'quote.query': '查詢報價',
  'photo.upload': '上傳施工照片',
  'location.record': '紀錄施工地點',
}

export const NLP_STATUS_LABELS: Record<SemanticStatus, string> = {
  unknown: '無法辨識',
  recognized: '已辨識，尚未執行',
  needs_clarification: '需要補充或確認資料',
}

export const NLP_KIND_LABELS: Record<'intent' | 'synonym' | 'example', string> = {
  intent: '操作詞',
  synonym: '同義詞',
  example: '完整語句範例',
}

export function intentLabel(value: string | null | undefined): string {
  return value && value in NLP_INTENT_LABELS
    ? NLP_INTENT_LABELS[value as IntentId]
    : '未指定操作'
}

export function statusLabel(value: string): string {
  return value in NLP_STATUS_LABELS
    ? NLP_STATUS_LABELS[value as SemanticStatus]
    : '狀態不明'
}
