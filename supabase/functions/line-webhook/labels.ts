import type { FlowType } from './types.ts'

export const FLOW_LABELS: Record<FlowType, string> = {
  photo_upload: '上傳照片',
  todos: '待辦事項',
  attendance: '出勤打卡',
  purchase: '記帳',
  location: '紀錄地點',
}

export const PHOTO_TYPE_LABELS: Record<string, string> = {
  before: '施工前',
  during: '施工中',
  after: '施工後',
  acceptance: '驗收',
  unclassified: '尚未分類',
}
