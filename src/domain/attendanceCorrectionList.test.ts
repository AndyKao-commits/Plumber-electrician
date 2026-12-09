import { describe, expect, it } from 'vitest'
import type { AttendanceCorrection } from '@/domain/types'
import { correctionMonth, correctionPersonName, filterCorrections, visibleCorrections } from '@/domain/attendanceCorrectionList'

const record = (id: string, overrides: Partial<AttendanceCorrection> = {}): AttendanceCorrection => ({
  id, organizationId: 'org', userId: 'staff-a', userName: '師傅甲',
  proposedClockInAt: '2026-11-30T16:30:00Z', proposedClockOutAt: '2026-12-01T09:00:00Z',
  reason: '忘記打卡', status: 'pending', createdAt: '2026-12-02T00:00:00Z',
  ...overrides,
})

describe('attendance correction history presentation', () => {
  const rows = [
    record('nov', { proposedClockInAt: '2026-11-30T15:30:00Z', createdAt: '2026-12-04T00:00:00Z' }),
    record('dec', { userId: 'staff-b', userName: '師傅乙' }),
    record('approved', { status: 'approved' }),
    record('rejected', { status: 'rejected' }),
  ]

  it('filters using Taipei attendance month instead of request month or UTC month', () => {
    expect(correctionMonth(rows[0])).toBe('2026-11')
    expect(correctionMonth(rows[1])).toBe('2026-12')
    expect(filterCorrections(rows, 'pending', '', '2026-12').map(r => r.id)).toEqual(['dec'])
  })
  it('sorts by actual proposed attendance time, newest first, without mutating source', () => {
    expect(filterCorrections(rows, 'pending', '', '').map(r => r.id)).toEqual(['dec', 'nov'])
    expect(rows.map(r => r.id)).toEqual(['nov', 'dec', 'approved', 'rejected'])
  })
  it('combines person, month and status filters and includes rejected history', () => {
    expect(filterCorrections(rows, 'approved', 'staff-a', '2026-12').map(r => r.id)).toEqual(['approved'])
    expect(filterCorrections(rows, 'rejected', 'staff-a', '').map(r => r.id)).toEqual(['rejected'])
    expect(filterCorrections(rows, 'approved', 'staff-b', '').length).toBe(0)
  })
  it('preserves team history visibility only for managers; own history for other roles', () => {
    expect(visibleCorrections(rows, 'staff-a', false).map(r => r.id)).toEqual(['nov', 'approved', 'rejected'])
    expect(visibleCorrections(rows, 'staff-a', true)).toHaveLength(4)
    expect(visibleCorrections(rows, undefined, true)).toEqual([])
  })
  it('does not guess missing names or substitute another member name', () => {
    const missing = record('missing', { userName: undefined })
    expect(correctionPersonName(missing, 'staff-a', '本人')).toBe('本人')
    expect(correctionPersonName(missing, 'staff-b', '其他人')).toBe('姓名未確認')
    expect(correctionPersonName(rows[0])).toBe('師傅甲')
  })
})
