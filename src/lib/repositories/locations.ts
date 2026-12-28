import { isUuid, requireUuid } from '@/lib/ids'
import type { AppUser, LocationCheckin } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { taipeiDateString } from '@/lib/time'
import type { LocationCheckinDeletePreview } from './deletePreviews'
import { sb } from './client'
import type { RepositoryContext } from './context'

function mapLocationCheckin(
  row: Record<string, unknown>,
  siteNames: Map<string, string>,
): LocationCheckin {
  const siteId = (row.site_id as string | null) ?? null
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    userId: String(row.user_id),
    recordedAt: String(row.recorded_at),
    source: row.source as LocationCheckin['source'],
    siteId,
    siteName: siteId ? siteNames.get(siteId) ?? null : null,
    label: (row.label as string | null) ?? null,
    address: (row.address as string | null) ?? null,
    latitude: (row.latitude as number | null) ?? null,
    longitude: (row.longitude as number | null) ?? null,
    note: (row.note as string | null) ?? null,
    attendanceId: (row.attendance_id as string | null) ?? null,
  }
}

export const locationsRepos = {
  async listLocationCheckins(input: {
    userId: string
    day?: string
    attendanceId?: string | null
  }): Promise<LocationCheckin[]> {
    const uid = requireUuid(input.userId, '使用者')
    let q = sb()
      .from('location_checkins')
      .select(
        'id, organization_id, user_id, recorded_at, source, site_id, label, address, latitude, longitude, note, attendance_id',
      )
      .eq('user_id', uid)
      .order('recorded_at', { ascending: true })
      .limit(200)

    if (input.attendanceId) {
      q = q.eq('attendance_id', requireUuid(input.attendanceId, '出勤'))
    } else if (input.day) {
      const dayStart = `${input.day}T00:00:00+08:00`
      const dayEnd = `${input.day}T23:59:59.999+08:00`
      q = q.gte('recorded_at', dayStart).lte('recorded_at', dayEnd)
    }

    const { data, error } = await q
    if (error) throw new AppError(toUserMessage(error, '無法載入地點紀錄'))

    const siteIds = [
      ...new Set(
        (data ?? [])
          .map((r) => r.site_id as string | null)
          .filter((id): id is string => Boolean(id)),
      ),
    ]
    let siteNames = new Map<string, string>()
    if (siteIds.length > 0) {
      const { data: sites } = await sb().from('sites').select('id, name').in('id', siteIds)
      siteNames = new Map((sites ?? []).map((s) => [String(s.id), String(s.name)]))
    }

    return (data ?? []).map((row) => mapLocationCheckin(row, siteNames))
  },

  async getLocationCheckinDeletePreview(locationId: string, assertConnected: () => void): Promise<LocationCheckinDeletePreview> {
    const id = requireUuid(locationId, '施工地點')
    assertConnected()
    const { data, error } = await sb().rpc('get_location_checkin_delete_preview', { p_location_id: id })
    if (error) throw new AppError(toUserMessage(error, '無法確認地點刪除範圍'))
    const preview = data as LocationCheckinDeletePreview | null
    if (!preview || preview.id !== id || typeof preview.userId !== 'string' || !isUuid(preview.userId)
      || (preview.attendanceId !== null && (typeof preview.attendanceId !== 'string' || !isUuid(preview.attendanceId)))
      || (preview.siteId !== null && (typeof preview.siteId !== 'string' || !isUuid(preview.siteId)))
      || typeof preview.recordedAt !== 'string' || !Number.isFinite(Date.parse(preview.recordedAt))
      || typeof preview.source !== 'string' || !preview.source
      || typeof preview.revision !== 'string' || !/^[0-9a-f]{32}$/.test(preview.revision)) {
      throw new AppError('地點刪除範圍未確認，請重新整理')
    }
    return preview
  },

  async deleteLocationCheckinConfirmed(locationId: string, preview: LocationCheckinDeletePreview, assertConnected: () => void): Promise<void> {
    const id = requireUuid(locationId, '施工地點')
    if (preview.id !== id) throw new AppError('地點與確認資料不符')
    assertConnected()
    const { data, error } = await sb().rpc('delete_location_checkin_confirmed', { p_location_id: id, p_preview: preview })
    if (error) throw new AppError(toUserMessage(error, '無法刪除地點紀錄'))
    if (!data || data.id !== id || data.revision !== preview.revision) {
      throw new AppError('地點刪除結果未確認，請重新整理後人工核對')
    }
  },

  async createLocationCheckin(
    actor: AppUser,
    input: {
      siteId?: string | null
      label?: string | null
      address?: string | null
      latitude?: number | null
      longitude?: number | null
      note?: string | null
      source?: LocationCheckin['source']
      expectedAttendanceId?: string
      assertConnected?: () => void
      recordedAt?: string
    },
  ): Promise<LocationCheckin> {
    input.assertConnected?.()
    const open = await this.getOpenAttendance(actor.id, input.assertConnected)
    input.assertConnected?.()
    if (!open) throw new AppError('請先上班打卡，再紀錄施工地點')
    if (input.expectedAttendanceId && open.id !== input.expectedAttendanceId) throw new AppError('原始定位班次已變更，請人工確認草稿')
    const recordedAt = input.recordedAt ?? new Date().toISOString()
    const stamp = Date.parse(recordedAt)
    if (!Number.isFinite(stamp) || stamp > Date.now() || stamp < Date.parse(open.clockInAt) || taipeiDateString(recordedAt) !== taipeiDateString(open.clockInAt) || taipeiDateString(recordedAt) !== taipeiDateString()) throw new AppError('定位時間不屬於目前班次，請人工確認草稿')
    const source = input.source ?? 'manual'
    if (source === 'web_gps') {
      const { data: recent, error: recentError } = await sb()
        .from('location_checkins')
        .select('id, organization_id, user_id, recorded_at, source, site_id, label, address, latitude, longitude, note, attendance_id')
        .eq('user_id', actor.id)
        .eq('attendance_id', open.id)
        .eq('source', 'web_gps')
        .gte('recorded_at', new Date(stamp - 60_000).toISOString())
        .lte('recorded_at', new Date(stamp + 60_000).toISOString())
        .order('recorded_at', { ascending: false })
        .limit(5)
      input.assertConnected?.()
      if (recentError) throw new AppError(toUserMessage(recentError, '無法檢查重複定位'))
      const duplicate = recent?.find(row => row.latitude != null && row.longitude != null &&
        input.latitude != null && input.longitude != null &&
        Math.abs(Number(row.latitude) - input.latitude) < 0.0001 &&
        Math.abs(Number(row.longitude) - input.longitude) < 0.0001)
      if (duplicate) return mapLocationCheckin(duplicate, new Map())
    }
    input.assertConnected?.()
    const { data, error } = await sb()
      .from('location_checkins')
      .insert({
        organization_id: actor.organizationId,
        user_id: actor.id,
        recorded_at: recordedAt,
        source,
        site_id: input.siteId || null,
        label: input.label?.trim() || null,
        address: input.address?.trim() || null,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        note: input.note?.trim() || null,
        attendance_id: open?.id ?? null,
      })
      .select(
        'id, organization_id, user_id, recorded_at, source, site_id, label, address, latitude, longitude, note, attendance_id',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法建立地點紀錄'))
    return mapLocationCheckin(data, new Map())
  },
} satisfies ThisType<Pick<RepositoryContext, 'getOpenAttendance'>>
