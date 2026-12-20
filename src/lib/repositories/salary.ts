import { createMissingDailyWages, DailyWageAlreadyExistsError, isDailyWageConflict, isLegacySalaryColumnError } from '@/lib/salaryWriteGuards'
import { requireUuid } from '@/lib/ids'
import { isBossLike } from '@/domain/roleGroups'
import { assertBossSalaryAction, assertCorrectionReason, assertPayType, assertSalaryAmount, assertSalaryCategory, canConfirmSalaryEntry, canMarkSalaryPaid, periodFromDate } from '@/domain/salary'
import type { AppUser, EmployeePaySetting, SalaryEntry, SalaryEntryCategory, SalaryEntryStatus, SalaryPayment, PayType } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { sb } from './client'
import type { RepositoryContext } from './context'

function mapPaySetting(row: Record<string, unknown>): EmployeePaySetting {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    userId: String(row.user_id),
    payType: row.pay_type as PayType,
    baseAmount: Number(row.base_amount),
    effectiveFrom: String(row.effective_from).slice(0, 10),
    note: (row.note as string | null) ?? null,
    updatedBy: (row.updated_by as string | null) ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
}

const SALARY_ENTRY_COLS =
  'id, organization_id, user_id, user_name, period_year, period_month, entry_date, category, amount, title, note, site_id, site_name, status, source, attendance_date, day_fraction, created_by, confirmed_by, confirmed_at, paid_by, paid_at, cancelled_by, cancelled_at, cancel_reason, created_at, updated_at'

const SALARY_ENTRY_COLS_LEGACY =
  'id, organization_id, user_id, user_name, period_year, period_month, entry_date, category, amount, title, note, site_id, site_name, status, created_by, confirmed_by, confirmed_at, paid_by, paid_at, cancelled_by, cancelled_at, cancel_reason, created_at, updated_at'

const SALARY_PAYMENT_COLS =
  'id, organization_id, employee_id, employee_name, settlement_year, settlement_month, amount, paid_on, note, created_by, created_at'

function mapSalaryEntry(row: Record<string, unknown>): SalaryEntry {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    userId: String(row.user_id),
    userName: String(row.user_name),
    periodYear: Number(row.period_year),
    periodMonth: Number(row.period_month),
    entryDate: String(row.entry_date).slice(0, 10),
    category: row.category as SalaryEntry['category'],
    amount: Number(row.amount),
    title: String(row.title),
    note: (row.note as string | null) ?? null,
    siteId: row.site_id ? String(row.site_id) : null,
    siteName: (row.site_name as string | null) ?? null,
    status: row.status as SalaryEntry['status'],
    source: (row.source as SalaryEntry['source']) ?? null,
    attendanceDate: row.attendance_date
      ? String(row.attendance_date).slice(0, 10)
      : null,
    dayFraction:
      row.day_fraction != null ? Number(row.day_fraction) : null,
    createdBy: String(row.created_by),
    confirmedBy: (row.confirmed_by as string | null) ?? null,
    confirmedAt: (row.confirmed_at as string | null) ?? null,
    paidBy: (row.paid_by as string | null) ?? null,
    paidAt: (row.paid_at as string | null) ?? null,
    cancelledBy: (row.cancelled_by as string | null) ?? null,
    cancelledAt: (row.cancelled_at as string | null) ?? null,
    cancelReason: (row.cancel_reason as string | null) ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
}

function mapSalaryPayment(row: Record<string, unknown>): SalaryPayment {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    employeeId: String(row.employee_id),
    employeeName: String(row.employee_name),
    settlementYear: Number(row.settlement_year),
    settlementMonth: Number(row.settlement_month),
    amount: Number(row.amount),
    paidOn: String(row.paid_on).slice(0, 10),
    note: (row.note as string | null) ?? null,
    createdBy: String(row.created_by),
    createdAt: String(row.created_at),
  }
}

export const salaryRepos = {
  async getEmployeePaySetting(
    actor: AppUser,
    userId: string,
  ): Promise<EmployeePaySetting | null> {
    const uid = requireUuid(userId, '使用者')
    if (!isBossLike(actor) && actor.id !== uid) {
      throw new AppError('只能查看自己的薪資設定')
    }
    const { data, error } = await sb()
      .from('employee_pay_settings')
      .select(
        'id, organization_id, user_id, pay_type, base_amount, effective_from, note, updated_by, created_at, updated_at',
      )
      .eq('user_id', uid)
      .order('effective_from', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) throw new AppError(toUserMessage(error, '無法讀取薪資設定'))
    return data ? mapPaySetting(data) : null
  },

  async upsertEmployeePaySetting(
    actor: AppUser,
    input: {
      userId: string
      payType: PayType
      baseAmount: number
      effectiveFrom: string
      note?: string | null
    },
  ): Promise<EmployeePaySetting> {
    assertBossSalaryAction(actor)
    const uid = requireUuid(input.userId, '使用者')
    const payType = assertPayType(input.payType)
    const baseAmount = Math.round(Number(input.baseAmount))
    if (!Number.isFinite(baseAmount) || baseAmount < 0) {
      throw new AppError('基本薪資需為 0 以上整數')
    }
    const effectiveFrom = input.effectiveFrom.slice(0, 10)
    const { data, error } = await sb().rpc('upsert_employee_pay_setting_atomic', {
      p_user_id: uid, p_pay_type: payType, p_base_amount: baseAmount,
      p_effective_from: effectiveFrom, p_note: input.note?.trim() || null,
    })
    if (error || !data) throw new AppError(toUserMessage(error, '無法儲存薪資設定'))
    const row = mapPaySetting(data)
    return row
  },

  async listSalaryEntries(
    actor: AppUser,
    input: { year: number; month: number; userId?: string },
  ): Promise<SalaryEntry[]> {
    const run = async (cols: string, offset: number) => {
      let q = sb()
        .from('salary_entries')
        .select(cols)
        .eq('period_year', input.year)
        .eq('period_month', input.month)
        .order('entry_date', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + 99)
      if (input.userId) {
        const uid = requireUuid(input.userId, '使用者')
        if (!isBossLike(actor) && actor.id !== uid) {
          throw new AppError('只能查看自己的薪資')
        }
        q = q.eq('user_id', uid)
      } else if (!isBossLike(actor)) {
        q = q.eq('user_id', actor.id)
      }
      return q
    }
    const rows: SalaryEntry[] = []
    let cols = SALARY_ENTRY_COLS
    for (let offset = 0; ; offset += 100) {
      let {data,error} = await run(cols,offset)
      if (offset === 0 && error && /source|attendance_date|day_fraction|column/i.test(error.message)) {
        cols = SALARY_ENTRY_COLS_LEGACY
        ;({data,error} = await run(cols,offset))
      }
      if (error) throw new AppError(toUserMessage(error,'無法載入薪資明細'))
      rows.push(...(data ?? []).map(row=>mapSalaryEntry(row as unknown as Record<string,unknown>)))
      if (!data || data.length < 100) return rows
    }
  },

  async createSalaryEntry(
    actor: AppUser,
    input: {
      userId: string
      userName: string
      entryDate: string
      category: SalaryEntryCategory
      amount: number
      title: string
      note?: string | null
      siteId?: string | null
      siteName?: string | null
      status?: SalaryEntryStatus
      source?: SalaryEntry['source']
      attendanceDate?: string | null
      dayFraction?: number | null
      assertConnected?: () => void
    },
  ): Promise<SalaryEntry> {
    assertBossSalaryAction(actor)
    const uid = requireUuid(input.userId, '使用者')
    const category = assertSalaryCategory(input.category)
    const amount = assertSalaryAmount(input.amount, category)
    const entryDate = input.entryDate.slice(0, 10)
    const { year, month } = periodFromDate(entryDate)
    const title = input.title.trim()
    if (!title) throw new AppError('請填項目名稱')
    const status = input.status ?? 'pending'
    const payload: Record<string, unknown> = {
      user_id: uid,
      user_name: input.userName.trim() || '員工',
      period_year: year,
      period_month: month,
      entry_date: entryDate,
      category,
      amount,
      title,
      note: input.note?.trim() || null,
      site_id: input.siteId || null,
      site_name: input.siteName?.trim() || null,
      status,
      created_by: actor.id,
      source: input.source ?? 'manual',
      attendance_date: input.attendanceDate?.slice(0, 10) || null,
      day_fraction: input.dayFraction ?? null,
    }
    input.assertConnected?.()
    let { data, error } = await sb()
      .from('salary_entries')
      .insert(payload)
      .select(SALARY_ENTRY_COLS)
      .single()
    if (error && input.source !== 'attendance_daily' && isLegacySalaryColumnError(error)) {
      delete payload.source
      delete payload.attendance_date
      delete payload.day_fraction
      input.assertConnected?.()
      ;({ data, error } = await sb()
        .from('salary_entries')
        .insert(payload)
        .select(SALARY_ENTRY_COLS_LEGACY)
        .single())
    }
    if (error && input.source === 'attendance_daily' && (isDailyWageConflict(error) || (error.code === '23505' && /\bdeleted_daily_wage_dates_pkey\b/.test(error.message ?? '')))) {
      throw new DailyWageAlreadyExistsError()
    }
    if (error) throw new AppError(toUserMessage(error, '無法新增薪資項目'))
    const row = mapSalaryEntry(data as Record<string, unknown>)
    return row
  },

  async listSalaryPayments(
    actor: AppUser,
    input: { year: number; month: number; employeeId?: string },
  ): Promise<SalaryPayment[]> {
    const rows: SalaryPayment[] = []
    for (let offset = 0; ; offset += 100) {
    let q = sb()
      .from('salary_payments')
      .select(SALARY_PAYMENT_COLS)
      .eq('settlement_year', input.year)
      .eq('settlement_month', input.month)
      .order('paid_on', { ascending: true })
      .order('id', { ascending: true })
      .range(offset,offset+99)
    if (input.employeeId) {
      const uid = requireUuid(input.employeeId, '使用者')
      if (!isBossLike(actor) && actor.id !== uid) {
        throw new AppError('只能查看自己的薪資付款')
      }
      q = q.eq('employee_id', uid)
    } else if (!isBossLike(actor)) {
      q = q.eq('employee_id', actor.id)
    }
    const { data, error } = await q
    if (error) {
      throw new AppError(toUserMessage(error, '無法載入付款紀錄'))
    }
    rows.push(...(data ?? []).map(row=>mapSalaryPayment(row as Record<string,unknown>)))
    if (!data || data.length < 100) return rows
    }
  },

  async createSalaryPayment(
    actor: AppUser,
    input: {
      employeeId: string
      employeeName: string
      settlementYear: number
      settlementMonth: number
      amount: number
      paidOn: string
      note?: string | null
    },
  ): Promise<SalaryPayment> {
    assertBossSalaryAction(actor)
    const uid = requireUuid(input.employeeId, '使用者')
    const amount = Math.round(Number(input.amount))
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new AppError('實付金額需為正整數')
    }
    const paidOn = input.paidOn.slice(0, 10)
    const { data, error } = await sb()
      .from('salary_payments')
      .insert({
        employee_id: uid,
        employee_name: input.employeeName.trim() || '員工',
        settlement_year: input.settlementYear,
        settlement_month: input.settlementMonth,
        amount,
        paid_on: paidOn,
        note: input.note?.trim() || null,
        created_by: actor.id,
      })
      .select(SALARY_PAYMENT_COLS)
      .single()
    if (error) {
      if (/salary_payments|schema cache|relation/i.test(error.message)) {
        throw new AppError(
          '後端尚未安裝付款表。請套用 migration：20261117_salary_payments_daily_wage.sql',
        )
      }
      throw new AppError(toUserMessage(error, '無法新增付款'))
    }
    const row = mapSalaryPayment(data as Record<string, unknown>)
    return row
  },

  async syncAttendanceDailyWages(
    actor: AppUser,
    input: {
      userId: string
      userName: string
      year: number
      month: number
      assertConnected?: () => void
    },
  ): Promise<{ created: number }> {
    input.assertConnected?.()
    assertBossSalaryAction(actor)
    const uid = requireUuid(input.userId, '使用者')
    const setting = await this.getEmployeePaySetting(actor, uid)
    if (!setting || setting.payType !== 'daily') {
      return { created: 0 }
    }
    const [attendance, existing, deletedDates] = await Promise.all([
      this.listAttendanceForMonth(actor, {
        userId: uid,
        year: input.year,
        month: input.month,
      }),
      this.listSalaryEntries(actor, {
        year: input.year,
        month: input.month,
        userId: uid,
      }),
      sb().rpc('list_deleted_daily_wage_dates', { p_employee: uid, p_year: input.year, p_month: input.month }),
    ])
    if (deletedDates.error) throw new AppError(toUserMessage(deletedDates.error, '無法確認已刪除日薪日期'))
    if (!Array.isArray(deletedDates.data) || deletedDates.data.some((date: unknown) => typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date))) throw new AppError('無法確認已刪除日薪日期')
    const excluded = new Set<string>(deletedDates.data)
    const { buildDailyWageDrafts } = await import('@/domain/salaryDailyWage')
    // dynamic import keeps cold path light
    const drafts = buildDailyWageDrafts({
      attendance,
      dailyRate: setting.baseAmount,
      existingEntries: existing,
    }).filter(draft => !excluded.has(draft.attendanceDate))
    const created = await createMissingDailyWages(drafts, async (d) => {
      input.assertConnected?.()
      await this.createSalaryEntry(actor, {
        assertConnected: input.assertConnected,
        userId: uid,
        userName: input.userName,
        entryDate: d.attendanceDate,
        category: 'base',
        amount: d.amount,
        title: d.title,
        note: d.note,
        status: 'pending',
        source: 'attendance_daily',
        attendanceDate: d.attendanceDate,
        dayFraction: d.dayFraction,
      })
    })
    return { created }
  },

  async updateSalaryEntryStatus(
    actor: AppUser,
    input: {
      id: string
      status: 'confirmed' | 'paid' | 'cancelled' | 'pending'
      reason?: string | null
    },
  ): Promise<SalaryEntry> {
    assertBossSalaryAction(actor)
    const id = requireUuid(input.id, '薪資項目')
    const { data: current, error: loadError } = await sb()
      .from('salary_entries')
      .select(
        SALARY_ENTRY_COLS,
      )
      .eq('id', id)
      .single()
    if (loadError || !current) {
      throw new AppError(toUserMessage(loadError, '找不到薪資項目'))
    }
    const before = mapSalaryEntry(current)
    const now = new Date().toISOString()
    const patch: Record<string, unknown> = {
      status: input.status,
      updated_at: now,
    }
    if (input.status === 'confirmed') {
      if (!canConfirmSalaryEntry(before.status)) {
        throw new AppError('此狀態不可確認')
      }
      patch.confirmed_by = actor.id
      patch.confirmed_at = now
    } else if (input.status === 'paid') {
      if (!canMarkSalaryPaid(before.status)) {
        throw new AppError('僅已確認項目可標記支付')
      }
      patch.paid_by = actor.id
      patch.paid_at = now
    } else if (input.status === 'cancelled') {
      patch.cancelled_by = actor.id
      patch.cancelled_at = now
      patch.cancel_reason = input.reason?.trim() || null
    } else if (input.status === 'pending') {
      if (before.status === 'confirmed' || before.status === 'paid') {
        throw new AppError('已確認／已支付不可直接退回；請用更正')
      }
    }
    const { data, error } = await sb()
      .from('salary_entries')
      .update(patch)
      .eq('id', id)
      .eq('updated_at', current.updated_at)
      .select(
        SALARY_ENTRY_COLS,
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法更新薪資狀態'))
    const row = mapSalaryEntry(data)
    return row
  },

  async correctSalaryEntry(
    actor: AppUser,
    input: {
      id: string
      amount: number
      title?: string
      note?: string | null
      reason: string
    },
  ): Promise<SalaryEntry> {
    assertBossSalaryAction(actor)
    const id = requireUuid(input.id, '薪資項目')
    const reason = assertCorrectionReason(input.reason)
    const { data: current, error: loadError } = await sb()
      .from('salary_entries')
      .select(
        SALARY_ENTRY_COLS,
      )
      .eq('id', id)
      .single()
    if (loadError || !current) {
      throw new AppError(toUserMessage(loadError, '找不到薪資項目'))
    }
    const before = mapSalaryEntry(current)
    if (before.status !== 'confirmed' && before.status !== 'paid') {
      throw new AppError('僅已確認／已支付項目需走更正流程')
    }
    const amount = assertSalaryAmount(input.amount, before.category)
    const { data, error } = await sb().rpc('correct_salary_entry_atomic', {
      p_id: id, p_amount: amount, p_title: input.title?.trim() || null,
      p_note: input.note?.trim() || null, p_note_provided: input.note !== undefined,
      p_reason: reason, p_expected_updated_at: current.updated_at,
    })
    if (error || !data) throw new AppError(toUserMessage(error, '無法更正薪資'))
    const after = mapSalaryEntry(data)
    return after
  },
} satisfies ThisType<Pick<RepositoryContext, 'createSalaryEntry' | 'getEmployeePaySetting' | 'listAttendanceForMonth' | 'listSalaryEntries'>>
