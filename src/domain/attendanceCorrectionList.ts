import type { AttendanceCorrection, AttendanceCorrectionStatus } from '@/domain/types'
import { taipeiDateString } from '@/lib/time'

export const correctionStatuses: readonly AttendanceCorrectionStatus[] = ['pending', 'approved', 'rejected']

export function correctionMonth(record: AttendanceCorrection): string {
  return taipeiDateString(record.proposedClockInAt).slice(0, 7)
}

export function visibleCorrections(records: readonly AttendanceCorrection[], userId: string | undefined, isManager: boolean): AttendanceCorrection[] {
  if (!userId) return []
  return records.filter(record => isManager || record.userId === userId)
}

export function filterCorrections(records: readonly AttendanceCorrection[], status: AttendanceCorrectionStatus, person: string, month: string): AttendanceCorrection[] {
  return records.filter(record => record.status === status && (!person || record.userId === person) && (!month || correctionMonth(record) === month))
    .sort((a, b) => Date.parse(b.proposedClockInAt) - Date.parse(a.proposedClockInAt) || Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.id.localeCompare(b.id))
}

export function correctionPersonName(record: AttendanceCorrection, ownId?: string, ownName?: string): string {
  return record.userName?.trim() || (record.userId === ownId ? ownName?.trim() : '') || '姓名未確認'
}
