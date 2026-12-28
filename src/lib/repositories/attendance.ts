import { assertCanApproveAttendanceCorrection, assertPermission, canSelfApprove, assertSameOrganization, hasPermission, PERMISSIONS } from '@/domain/permissions'
import { optionalUuid, requireUuid } from '@/lib/ids'
import { safeNotify, safeNotifyApprovers } from '@/lib/lineNotify'
import { isBossLike, permissionRoleOf } from '@/domain/roleGroups'
import type { AppUser, AttendanceCorrection, AttendanceRecord, TeamPresence } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { formatTaipei, taipeiDateString } from '@/lib/time'
import { sb } from './client'

async function notifyAttendanceApprovers(
  record: AttendanceRecord,
  action: '上班' | '下班',
): Promise<void> {
  try {
    const [{ data: profile }, { data: site }, { data: location }] = await Promise.all([
      sb().from('profiles').select('name').eq('id', record.userId).maybeSingle(),
      record.siteId
        ? sb().from('sites').select('name, address').eq('id', record.siteId).maybeSingle()
        : Promise.resolve({ data: null }),
      sb()
        .from('location_checkins')
        .select('address, label')
        .eq('attendance_id', record.id)
        .order('recorded_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ])
    const personName = String(profile?.name ?? '成員').trim() || '成員'
    const siteName = site?.name ? String(site.name).trim() : ''
    const siteAddress = site?.address ? String(site.address).trim() : ''
    const address = String(location?.address ?? '').trim()
    const label = String(location?.label ?? '').trim()
    const place = address || siteAddress || label || siteName || '地址解析失敗'
    const at = action === '上班' ? record.clockInAt : record.clockOutAt ?? new Date().toISOString()
    await safeNotifyApprovers({
      eventType: action === '上班' ? 'attendance.clock_in' : 'attendance.clock_out',
      title: `出勤：${action}打卡`,
      detail: `${personName} 打卡${action} ${formatTaipei(new Date(at), 'HH:mm')} · 地址：${place}`,
      href: '/team',
      asTodo: false,
    })
  } catch (error) {
    console.warn('[attendance] supervisor notification failed', error)
  }
}

function mapAttendance(row: Record<string, unknown>): AttendanceRecord {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    userId: String(row.user_id),
    status: row.status as AttendanceRecord['status'],
    clockInAt: String(row.clock_in_at),
    clockOutAt: (row.clock_out_at as string | null) ?? null,
    siteId: (row.site_id as string | null) ?? null,
    jobType: (row.job_type as AttendanceRecord['jobType']) ?? null,
    latitude: (row.latitude as number | null) ?? null,
    longitude: (row.longitude as number | null) ?? null,
    note: (row.note as string | null) ?? null,
  }
}

const ATTENDANCE_CORRECTION_COLS =
  'id, organization_id, user_id, attendance_id, proposed_clock_in_at, proposed_clock_out_at, proposed_site_id, reason, status, original_clock_in_at, original_clock_out_at, original_site_id, effective_clock_in_at, effective_clock_out_at, effective_site_id, reviewed_by, reviewed_at, review_note, created_at'

function mapAttendanceCorrection(row: Record<string, unknown>): AttendanceCorrection {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    userId: String(row.user_id),
    attendanceId: (row.attendance_id as string | null) ?? null,
    proposedClockInAt: String(row.proposed_clock_in_at),
    proposedClockOutAt: (row.proposed_clock_out_at as string | null) ?? null,
    proposedSiteId: (row.proposed_site_id as string | null) ?? null,
    reason: String(row.reason),
    status: row.status as AttendanceCorrection['status'],
    originalClockInAt: (row.original_clock_in_at as string | null) ?? null,
    originalClockOutAt: (row.original_clock_out_at as string | null) ?? null,
    originalSiteId: (row.original_site_id as string | null) ?? null,
    effectiveClockInAt: (row.effective_clock_in_at as string | null) ?? null,
    effectiveClockOutAt: (row.effective_clock_out_at as string | null) ?? null,
    effectiveSiteId: (row.effective_site_id as string | null) ?? null,
    reviewedBy: (row.reviewed_by as string | null) ?? null,
    reviewedAt: (row.reviewed_at as string | null) ?? null,
    reviewNote: (row.review_note as string | null) ?? null,
    createdAt: String(row.created_at),
  }
}

/** Resolve only names for correction rows already visible under attendance RLS. */
async function attachCorrectionNames(actor: AppUser, records: AttendanceCorrection[]): Promise<AttendanceCorrection[]> {
  const ids = [...new Set(records.map(record => record.userId).filter(id => id !== actor.id))]
  const names = new Map<string, string>([[actor.id, actor.name]])
  if (ids.length > 0) {
    const { data, error } = await sb().from('profiles').select('id, name').eq('organization_id', actor.organizationId).in('id', ids)
    if (!error) for (const profile of data ?? []) names.set(String(profile.id), String(profile.name))
  }
  return records.map(record => ({ ...record, userName: names.get(record.userId) }))
}

export const attendanceRepos = {
  async getOpenAttendance(userId: string, assertConnected?: () => void): Promise<AttendanceRecord | null> {
    requireUuid(userId, '使用者')
    assertConnected?.()
    const { error: autoCloseError } = await sb().rpc(
      'auto_close_my_expired_attendance',
    )
    if (autoCloseError) {
      throw new AppError(toUserMessage(autoCloseError, '無法檢查跨日出勤'))
    }
    assertConnected?.()
    const { data, error } = await sb()
      .from('attendance')
      .select(
        'id, organization_id, user_id, status, clock_in_at, clock_out_at, site_id, job_type, latitude, longitude, note',
      )
      .eq('user_id', userId)
      .eq('status', 'clocked_in')
      .maybeSingle()
    if (error) throw new AppError(toUserMessage(error, '無法讀取出勤狀態'))
    return data ? mapAttendance(data) : null
  },

  async getClockInAddress(record: AttendanceRecord): Promise<string | null> {
    const { data, error } = await sb()
      .from('location_checkins')
      .select('address')
      .eq('organization_id', requireUuid(record.organizationId, '團隊'))
      .eq('user_id', requireUuid(record.userId, '使用者'))
      .eq('attendance_id', requireUuid(record.id, '出勤'))
      .eq('recorded_at', record.clockInAt)
      .eq('source', 'web_gps')
      .limit(1)
      .maybeSingle()
    if (error) throw new AppError(toUserMessage(error, '無法讀取打卡地址'))
    return data?.address?.trim() || null
  },

  async listAttendance(userId: string): Promise<AttendanceRecord[]> {
    requireUuid(userId, '使用者')
    const { data, error } = await sb()
      .from('attendance')
      .select(
        'id, organization_id, user_id, status, clock_in_at, clock_out_at, site_id, job_type, latitude, longitude, note',
      )
      .eq('user_id', userId)
      .order('clock_in_at', { ascending: false })
      .limit(50)
    if (error) throw new AppError(toUserMessage(error, '無法讀取出勤紀錄'))
    return (data ?? []).map((row) => mapAttendance(row))
  },

  async listAttendanceForMonth(
    actor: AppUser,
    input: { userId: string; year: number; month: number },
  ): Promise<AttendanceRecord[]> {
    const uid = requireUuid(input.userId, '使用者')
    if (!isBossLike(actor) && actor.id !== uid) {
      throw new AppError('只能查看自己的出勤')
    }
    const mm = String(input.month).padStart(2, '0')
    const start = `${input.year}-${mm}-01T00:00:00+08:00`
    const endMonth = input.month === 12 ? 1 : input.month + 1
    const endYear = input.month === 12 ? input.year + 1 : input.year
    const end = `${endYear}-${String(endMonth).padStart(2, '0')}-01T00:00:00+08:00`
    const { data, error } = await sb()
      .from('attendance')
      .select(
        'id, organization_id, user_id, status, clock_in_at, clock_out_at, site_id, job_type, latitude, longitude, note',
      )
      .eq('user_id', uid)
      .gte('clock_in_at', start)
      .lt('clock_in_at', end)
      .order('clock_in_at', { ascending: true })
      .limit(200)
    if (error) throw new AppError(toUserMessage(error, '無法讀取出勤紀錄'))
    return (data ?? []).map((row) => mapAttendance(row))
  },

  async clockIn(input: {
    userId: string
    latitude: number
    longitude: number
    locationLabel: string
    locationAddress: string
    assertConnected?: () => void
  }): Promise<AttendanceRecord> {
    const userId = requireUuid(input.userId, '使用者')
    input.assertConnected?.()
    const { data, error } = await sb().rpc('clock_in_with_address_atomic', {
      p_latitude: input.latitude,
      p_longitude: input.longitude,
      p_label: input.locationLabel,
      p_address: input.locationAddress,
    })
    input.assertConnected?.()
    if (error || !data) throw new AppError(toUserMessage(error, '上班打卡失敗'))
    const record = mapAttendance(data)
    if (record.userId !== userId) throw new AppError('出勤帳號不一致，請重新登入')
    void notifyAttendanceApprovers(record, '上班')
    return { ...record, locationAddress: input.locationAddress }
  },

  async clockOut(input: {
    userId: string
    latitude: number
    longitude: number
    locationLabel: string
    locationAddress: string
    assertConnected?: () => void
  }): Promise<AttendanceRecord> {
    const userId = requireUuid(input.userId, '使用者')
    input.assertConnected?.()
    const { data, error } = await sb().rpc('clock_out_with_address_atomic', {
      p_latitude: input.latitude,
      p_longitude: input.longitude,
      p_label: input.locationLabel,
      p_address: input.locationAddress,
    })
    input.assertConnected?.()
    if (error || !data) throw new AppError(toUserMessage(error, '下班打卡失敗'))
    const record = mapAttendance(data)
    if (record.userId !== userId) throw new AppError('出勤帳號不一致，請重新登入')
    void notifyAttendanceApprovers(record, '下班')
    return { ...record, locationAddress: input.locationAddress }
  },

  async assignSite(userId: string, siteId: string): Promise<AttendanceRecord> {
    const uid = requireUuid(userId, '使用者')
    const sid = requireUuid(siteId, '工地')
    const { data, error } = await sb().rpc('assign_attendance_site_atomic', { p_site_id: sid })
    if (error) throw new AppError(toUserMessage(error, '無法更新目前工地'))
    if (!data || data.user_id !== uid || data.site_id !== sid) throw new AppError('未確認工地指派，請重新整理確認結果')
    return mapAttendance(data)
  },

  async listAttendanceCorrections(actor: AppUser): Promise<AttendanceCorrection[]> {
    requireUuid(actor.id, '使用者')
    let query = sb()
      .from('attendance_corrections')
      .select(ATTENDANCE_CORRECTION_COLS)
      .order('created_at', { ascending: false })
      .limit(50)

    if (
      !hasPermission(
        permissionRoleOf(actor),
        PERMISSIONS.ATTENDANCE_CORRECT_APPROVE,
      )
    ) {
      query = query.eq('user_id', actor.id)
    }

    const { data, error } = await query
    if (error) throw new AppError(toUserMessage(error, '無法載入補打卡申請'))
    return attachCorrectionNames(actor, (data ?? []).map((row) => mapAttendanceCorrection(row)))
  },

  async listPendingAttendanceCorrections(
    actor: AppUser,
  ): Promise<AttendanceCorrection[]> {
    assertPermission(
      permissionRoleOf(actor),
      PERMISSIONS.ATTENDANCE_CORRECT_APPROVE,
    )
    const { data, error } = await sb()
      .from('attendance_corrections')
      .select(ATTENDANCE_CORRECTION_COLS)
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .limit(50)
    if (error) throw new AppError(toUserMessage(error, '無法載入待核准補打卡'))
    const records = (data ?? [])
      .map((row) => mapAttendanceCorrection(row))
      .filter(
        (c) =>
          c.userId !== actor.id ||
          canSelfApprove(permissionRoleOf(actor)),
      )
    return attachCorrectionNames(actor, records)
  },

  async applyAttendanceCorrection(
    actor: AppUser,
    input: {
      clientOperationId?: string | null
      attendanceId?: string | null
      proposedClockInAt: string
      proposedClockOutAt?: string | null
      proposedSiteId?: string | null
      reason: string
    },
  ): Promise<AttendanceCorrection> {
    assertPermission(permissionRoleOf(actor), PERMISSIONS.ATTENDANCE_OWN)
    const reason = input.reason.trim()
    if (reason.length < 2) throw new AppError('請填寫補打卡原因')

    const clockIn = new Date(input.proposedClockInAt)
    if (Number.isNaN(clockIn.getTime())) throw new AppError('上班時間無效')
    let clockOutIso: string | null = null
    if (input.proposedClockOutAt) {
      const clockOut = new Date(input.proposedClockOutAt)
      if (Number.isNaN(clockOut.getTime())) throw new AppError('下班時間無效')
      if (clockOut.getTime() < clockIn.getTime()) {
        throw new AppError('下班時間不可早於上班時間')
      }
      clockOutIso = clockOut.toISOString()
    }

    const attendanceId = optionalUuid(input.attendanceId ?? '', '出勤')
    const proposedSiteId = optionalUuid(input.proposedSiteId ?? '', '工地')

    const operationId = optionalUuid(input.clientOperationId ?? '', '操作識別碼')
    const readExisting = async (): Promise<AttendanceCorrection | null> => {
      if (!operationId) return null
      const { data: existing, error: lookupError } = await sb().from('attendance_corrections')
        .select(ATTENDANCE_CORRECTION_COLS)
        .eq('organization_id', actor.organizationId)
        .eq('user_id', actor.id)
        .eq('client_operation_id', operationId)
        .maybeSingle()
      if (lookupError) throw new AppError(toUserMessage(lookupError, '無法確認既有補打卡申請'))
      if (!existing) return null
      if ((existing.attendance_id ?? null) !== attendanceId ||
          new Date(String(existing.proposed_clock_in_at)).toISOString() !== clockIn.toISOString() ||
          (existing.proposed_clock_out_at ? new Date(String(existing.proposed_clock_out_at)).toISOString() : null) !== clockOutIso ||
          (existing.proposed_site_id ?? null) !== proposedSiteId ||
          String(existing.reason) !== reason) throw new AppError('相同操作識別碼對應不同申請內容，請確認原有申請')
      return mapAttendanceCorrection(existing)
    }
    const existing = await readExisting()
    if (existing) return existing

    let originalClockInAt: string | null = null
    let originalClockOutAt: string | null = null
    let originalSiteId: string | null = null

    if (attendanceId) {
      const { data: att, error: attError } = await sb()
        .from('attendance')
        .select(
          'id, organization_id, user_id, clock_in_at, clock_out_at, site_id',
        )
        .eq('id', attendanceId)
        .maybeSingle()
      if (attError) throw new AppError(toUserMessage(attError, '無法讀取出勤'))
      if (!att) throw new AppError('找不到出勤紀錄')
      if (String(att.user_id) !== actor.id) {
        throw new AppError('只能更正自己的出勤')
      }
      assertSameOrganization(actor.organizationId, String(att.organization_id))
      originalClockInAt = String(att.clock_in_at)
      originalClockOutAt = (att.clock_out_at as string | null) ?? null
      originalSiteId = (att.site_id as string | null) ?? null
    }

    const { data, error } = await sb()
      .from('attendance_corrections')
      .insert({
        ...(operationId ? { client_operation_id: operationId } : {}),
        organization_id: actor.organizationId,
        user_id: actor.id,
        attendance_id: attendanceId,
        proposed_clock_in_at: clockIn.toISOString(),
        proposed_clock_out_at: clockOutIso,
        proposed_site_id: proposedSiteId,
        reason,
        status: 'pending',
        original_clock_in_at: originalClockInAt,
        original_clock_out_at: originalClockOutAt,
        original_site_id: originalSiteId,
      })
      .select(ATTENDANCE_CORRECTION_COLS)
      .single()
    if (error?.code === '23505' && operationId) {
      const duplicate = await readExisting()
      if (duplicate) return duplicate
    }
    if (error) throw new AppError(toUserMessage(error, '補打卡申請失敗'))

    const correction = mapAttendanceCorrection(data)
    void safeNotifyApprovers({
      eventType: 'attendance.correction_pending',
      title: `補打卡待核准：${actor.name}`,
      detail: reason,
      href: '/attendance',
      asTodo: true,
    })
    return correction
  },

  async approveAttendanceCorrection(
    actor: AppUser,
    correctionId: string,
  ): Promise<AttendanceCorrection> {
    const id = requireUuid(correctionId, '補打卡')
    const { data: current, error: loadError } = await sb()
      .from('attendance_corrections')
      .select(ATTENDANCE_CORRECTION_COLS)
      .eq('id', id)
      .maybeSingle()
    if (loadError) throw new AppError(toUserMessage(loadError, '無法讀取補打卡'))
    if (!current) throw new AppError('找不到補打卡申請')
    if (current.status !== 'pending') throw new AppError('此申請不在待核准狀態')
    assertSameOrganization(actor.organizationId, String(current.organization_id))
    assertCanApproveAttendanceCorrection({
      actorRole: permissionRoleOf(actor),
      actorId: actor.id,
      requesterId: String(current.user_id),
    })

    const { data, error } = await sb()
      .rpc('approve_attendance_correction_atomic', { p_correction_id: id })
      .single()
    if (error) throw new AppError(toUserMessage(error, '核准補打卡失敗'))
    if (!data) throw new AppError('核准補打卡未回傳結果')

    const correction = mapAttendanceCorrection(data as Record<string, unknown>)
    void safeNotify({
      recipientIds: [correction.userId],
      eventType: 'attendance.correction_approved',
      title: '補打卡已核准',
      detail: correction.reason,
      href: '/attendance',
      asTodo: false,
    })
    return correction
  },

  async rejectAttendanceCorrection(
    actor: AppUser,
    correctionId: string,
    reason: string,
  ): Promise<AttendanceCorrection> {
    const id = requireUuid(correctionId, '補打卡')
    const trimmed = reason.trim()
    if (!trimmed) throw new AppError('駁回必須填寫原因')

    const { data: current, error: loadError } = await sb()
      .from('attendance_corrections')
      .select(ATTENDANCE_CORRECTION_COLS)
      .eq('id', id)
      .maybeSingle()
    if (loadError) throw new AppError(toUserMessage(loadError, '無法讀取補打卡'))
    if (!current) throw new AppError('找不到補打卡申請')
    if (current.status !== 'pending') throw new AppError('此申請不在待核准狀態')
    assertSameOrganization(actor.organizationId, String(current.organization_id))
    assertCanApproveAttendanceCorrection({
      actorRole: permissionRoleOf(actor),
      actorId: actor.id,
      requesterId: String(current.user_id),
    })

    const { data, error } = await sb()
      .from('attendance_corrections')
      .update({
        status: 'rejected',
        review_note: trimmed,
        reviewed_by: actor.id,
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('status', 'pending')
      .select(ATTENDANCE_CORRECTION_COLS)
      .single()
    if (error) throw new AppError(toUserMessage(error, '駁回補打卡失敗'))

    const correction = mapAttendanceCorrection(data)
    void safeNotify({
      recipientIds: [correction.userId],
      eventType: 'attendance.correction_rejected',
      title: '補打卡已駁回',
      detail: trimmed,
      href: '/attendance',
      asTodo: false,
    })
    return correction
  },

  /**
   * Today’s team: only members with attendance today.
   * Shows 最後地點 (footprint or site), not full GPS for peers.
   */
  async listTeamPresence(): Promise<TeamPresence[]> {
    const day = taipeiDateString()
    const dayStart = `${day}T00:00:00+08:00`
    const dayEnd = `${day}T23:59:59.999+08:00`

    const { data: shifts, error: attError } = await sb()
      .from('attendance')
      .select('id, user_id, status, clock_in_at, clock_out_at, site_id')
      .gte('clock_in_at', dayStart)
      .lte('clock_in_at', dayEnd)
      .order('clock_in_at', { ascending: false })
    if (attError) throw new AppError(toUserMessage(attError, '無法載入到班狀態'))

    if (!shifts?.length) return []

    const latestByUser = new Map<string, (typeof shifts)[number]>()
    for (const row of shifts) {
      const uid = String(row.user_id)
      if (!latestByUser.has(uid)) latestByUser.set(uid, row)
    }

    const userIds = [...latestByUser.keys()]
    const { data: profiles, error: profileError } = await sb()
      .from('profiles')
      .select('id, name, account_status, login_id, phone')
      .in('id', userIds)
    if (profileError) throw new AppError(toUserMessage(profileError, '無法載入團隊'))
    // Hide soft-deleted / disabled shells so they don't look like duplicate teammates.
    const activeProfiles = (profiles ?? []).filter((p) => {
      const status = String(p.account_status ?? 'active')
      if (status === 'disabled') return false
      if (String(p.name ?? '').includes('（已刪除）')) return false
      return true
    })
    const activeIds = new Set(activeProfiles.map((p) => String(p.id)))
    const nameById = new Map(
      activeProfiles.map((p) => [String(p.id), String(p.name)]),
    )

    const { data: checkins, error: locError } = await sb()
      .from('location_checkins')
      .select(
        'user_id, recorded_at, label, address, site_id, latitude, longitude',
      )
      .in('user_id', userIds)
      .gte('recorded_at', dayStart)
      .lte('recorded_at', dayEnd)
      .order('recorded_at', { ascending: false })
    if (locError) throw new AppError(toUserMessage(locError, '無法載入地點紀錄'))

    const latestLocByUser = new Map<
      string,
      {
        user_id: unknown
        recorded_at: unknown
        label: unknown
        address: unknown
        site_id: unknown
        latitude: unknown
        longitude: unknown
      }
    >()
    for (const row of checkins ?? []) {
      const uid = String(row.user_id)
      if (!latestLocByUser.has(uid)) latestLocByUser.set(uid, row)
    }

    const siteIds = [
      ...new Set(
        [
          ...[...latestByUser.values()].map((s) => s.site_id as string | null),
          ...[...latestLocByUser.values()].map((c) => c.site_id as string | null),
        ].filter((id): id is string => Boolean(id)),
      ),
    ]
    let siteNames = new Map<string, string>()
    if (siteIds.length > 0) {
      const { data: sites, error: siteError } = await sb()
        .from('sites')
        .select('id, name')
        .in('id', siteIds)
      if (siteError) throw new AppError(toUserMessage(siteError, '無法載入工地名稱'))
      siteNames = new Map((sites ?? []).map((s) => [String(s.id), String(s.name)]))
    }

    return userIds
      .filter((uid) => activeIds.has(uid))
      .map((uid) => {
        const shift = latestByUser.get(uid)!
        const clockedIn = String(shift.status) === 'clocked_in'
        const siteId = shift.site_id as string | null
        const siteName = siteId ? siteNames.get(siteId) ?? null : null
        const loc = latestLocByUser.get(uid)
        let lastLocation: string | null = null
        let lastLocationAt: string | null = null
        if (loc) {
          lastLocationAt = String(loc.recorded_at)
          if (loc.site_id) {
            lastLocation = siteNames.get(String(loc.site_id)) ?? null
          }
          lastLocation =
            lastLocation ||
            (loc.label as string | null) ||
            (loc.address as string | null) ||
            (loc.latitude != null && loc.longitude != null
              ? `${Number(loc.latitude).toFixed(4)}, ${Number(loc.longitude).toFixed(4)}`
              : null)
        } else if (siteName) {
          lastLocation = siteName
          lastLocationAt = String(shift.clock_in_at)
        }

        return {
          userId: uid,
          name: nameById.get(uid) ?? '未知',
          clockedIn,
          siteName,
          lastLocation,
          lastLocationAt,
          clockInAt: String(shift.clock_in_at),
          clockOutAt: (shift.clock_out_at as string | null) ?? null,
        } satisfies TeamPresence
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'))
  },
}
