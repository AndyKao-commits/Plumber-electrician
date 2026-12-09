import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUser } from '@/domain/types'
import { DailyWageAlreadyExistsError } from './salaryWriteGuards'
import { supabaseRepos } from './supabaseRepos'

const db = vi.hoisted(() => ({
  from: vi.fn(),
  insert: vi.fn(),
  select: vi.fn(),
  single: vi.fn(),
}))
vi.mock('./supabase', () => ({ supabase: { from: db.from } }))

const actor = { id: '11111111-1111-1111-1111-111111111111', organizationId: '22222222-2222-2222-2222-222222222222', role: 'boss' } as AppUser
const daily = {
  userId: '33333333-3333-3333-3333-333333333333',
  userName: 'Synthetic employee',
  entryDate: '2026-11-10',
  category: 'base' as const,
  amount: 2500,
  title: '日薪出勤',
  status: 'pending' as const,
  source: 'attendance_daily' as const,
  attendanceDate: '2026-11-10',
  dayFraction: 1,
}
const missingColumn = { code: 'PGRST204', message: "Could not find the 'attendance_date' column" }

describe('salary repository write boundary (mocked Supabase transport)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    db.from.mockReturnValue({ insert: db.insert })
    db.insert.mockImplementation(() => ({ select: db.select }))
    db.select.mockReturnValue({ single: db.single })
  })
  afterEach(() => vi.restoreAllMocks())

  it('never falls back to an unkeyed insert for attendance daily wages', async () => {
    db.single.mockResolvedValue({ data: null, error: missingColumn })
    await expect(supabaseRepos.createSalaryEntry(actor, daily)).rejects.toThrow()
    expect(db.insert).toHaveBeenCalledTimes(1)
    expect(db.insert).toHaveBeenCalledWith(expect.objectContaining({
      source: 'attendance_daily', attendance_date: daily.attendanceDate, day_fraction: 1,
    }))
  })

  it('raises the typed conflict only for the daily wage index', async () => {
    db.single.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key violates unique constraint "salary_entries_daily_wage_uidx"' } })
    await expect(supabaseRepos.createSalaryEntry(actor, daily)).rejects.toBeInstanceOf(DailyWageAlreadyExistsError)
    expect(db.insert).toHaveBeenCalledTimes(1)
  })

  it('does not recreate a deliberately deleted attendance daily wage after a stale read', async () => {
    db.single.mockResolvedValue({ data: null, error: { code: '23505', message: '此日期日薪已由管理員刪除（deleted_daily_wage_dates_pkey）' } })
    await expect(supabaseRepos.createSalaryEntry(actor, daily)).rejects.toBeInstanceOf(DailyWageAlreadyExistsError)
    expect(db.insert).toHaveBeenCalledTimes(1)
  })

  it('propagates unrelated duplicate conflicts without another insert', async () => {
    db.single.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key violates unique constraint "salary_entries_pkey"' } })
    await expect(supabaseRepos.createSalaryEntry(actor, daily)).rejects.toThrow('資料重複')
    expect(db.insert).toHaveBeenCalledTimes(1)
  })

  it('does not retry an uncertain transport error even for manual salary', async () => {
    db.single.mockResolvedValue({ data: null, error: { message: 'network error on source column' } })
    await expect(supabaseRepos.createSalaryEntry(actor, { ...daily, source: 'manual' })).rejects.toThrow('網路連線失敗')
    expect(db.insert).toHaveBeenCalledTimes(1)
  })

  it('preserves manual legacy compatibility for a definite missing column', async () => {
    const payloads: Record<string, unknown>[] = []
    db.insert.mockImplementation((payload: Record<string, unknown>) => {
      payloads.push({ ...payload })
      return { select: db.select }
    })
    db.single.mockResolvedValueOnce({ data: null, error: missingColumn })
      .mockResolvedValueOnce({ data: { id: 'synthetic-entry', ...daily, user_id: daily.userId, amount: daily.amount, entry_date: daily.entryDate }, error: null })
    const audit = vi.spyOn(supabaseRepos, 'appendAuditLog').mockImplementation(async () => undefined as never)
    await expect(supabaseRepos.createSalaryEntry(actor, { ...daily, source: 'manual' })).resolves.toMatchObject({ id: 'synthetic-entry' })
    expect(payloads).toHaveLength(2)
    expect(payloads[0]).toHaveProperty('source', 'manual')
    expect(payloads[1]).not.toHaveProperty('source')
    expect(payloads[1]).not.toHaveProperty('attendance_date')
    expect(payloads[1]).not.toHaveProperty('day_fraction')
    // The authenticated salary INSERT now audits inside the database transaction.
    // Do not issue a second post-commit write; SQL rollback tests verify actual audit persistence.
    expect(audit).not.toHaveBeenCalled()
  })
})
