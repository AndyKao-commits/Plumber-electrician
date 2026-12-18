import type { AttendanceRecord } from './types'

export function attendanceStateLabel(input: { loading: boolean; error: unknown; openShift: AttendanceRecord | null }): string {
  return input.loading ? '讀取中…' : input.error ? '無法讀取' : input.openShift ? '上班中' : '未上班'
}

export function clockInAddressLabel(record: AttendanceRecord, loading: boolean, error: unknown): string {
  return loading ? '地址讀取中…' : error ? '地址無法讀取' : record.locationAddress?.trim() || '此筆紀錄未提供地址'
}

export function clockResultMessage(action: '上班' | '下班', record: AttendanceRecord): string {
  const address = record.locationAddress?.trim()
  return address ? `已${action}，地址：${address}` : `已${action}；未取得回傳地址，請查看出勤紀錄`
}
