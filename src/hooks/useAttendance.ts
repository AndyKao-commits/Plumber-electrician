import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { canSelfApprove, hasPermission, PERMISSIONS } from '@/domain/permissions'
import { permissionRoleOf } from '@/domain/roleGroups'
import type { AttendanceCorrection, AttendanceRecord, JobType } from '@/domain/types'
import { isFormalMode } from '@/lib/dataMode'
import { toUserMessage } from '@/lib/errors'
import { localDb } from '@/lib/localDb'
import { isBrowserOnline } from '@/lib/connectivity'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { reverseGeocode } from '@/lib/reverseGeocode'
import { writeBearingQueryOptions } from '@/lib/queryClient'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { noticeKeys } from '@/hooks/useNotices'
import { useUser } from '@/hooks/useUser'

export const attendanceKeys = {
  all: ['attendance'] as const,
  open: (userId: string) => [...attendanceKeys.all, 'open', userId] as const,
  history: (userId: string) => [...attendanceKeys.all, 'history', userId] as const,
  corrections: (userId: string) =>
    [...attendanceKeys.all, 'corrections', userId] as const,
  pendingCorrections: ['attendance', 'pending-corrections'] as const,
}

function requireConnection(): void {
  if (!isBrowserOnline()) throw new Error('目前網路未連線，請重新連線後再操作')
}

export async function getAddressPosition(): Promise<{
  latitude: number
  longitude: number
  address: string
  label: string
}> {
  if (!('geolocation' in navigator)) {
    throw new Error('此裝置不支援 GPS，無法完成含地址的打卡')
  }
  const position = await new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 15_000,
      maximumAge: 0,
    })
  }).catch(() => {
    throw new Error('無法取得 GPS，請開啟位置權限後再試')
  })
  const latitude = position.coords.latitude
  const longitude = position.coords.longitude
  const geo = await reverseGeocode(latitude, longitude)
  const address = geo?.address?.trim()
  if (!address) {
    throw new Error('暫時無法取得地址，請確認網路後重新打卡')
  }
  return {
    latitude,
    longitude,
    address,
    label: geo?.label?.trim() || address,
  }
}

export function useAttendance(userId: string | undefined) {
  const queryClient = useQueryClient()
  const formal = isFormalMode()
  const { user } = useUser()

  const openQuery = useQuery({
    ...writeBearingQueryOptions,
    queryKey: attendanceKeys.open(userId ?? 'anon'),
    enabled: Boolean(userId),
    queryFn: async (): Promise<AttendanceRecord | null> => {
      if (!userId) return null
      try {
        if (!formal) return localDb.getOpenAttendance(userId)
        requireConnection()
        return await runOnlineOperation(assertConnected => supabaseRepos.getOpenAttendance(userId, assertConnected))
      } catch (e) {
        throw new Error(toUserMessage(e, '無法讀取出勤狀態'))
      }
    },
  })

  const activeRecord = openQuery.data
  const addressQuery = useQuery({
    queryKey: [...attendanceKeys.all, 'clock-in-address', activeRecord?.organizationId, userId, activeRecord?.id, activeRecord?.clockInAt],
    enabled: Boolean(formal && activeRecord && userId),
    queryFn: async () => {
      if (!activeRecord) return null
      requireConnection()
      return supabaseRepos.getClockInAddress(activeRecord)
    },
  })

  const historyQuery = useQuery({
    queryKey: attendanceKeys.history(userId ?? 'anon'),
    enabled: Boolean(userId),
    queryFn: async (): Promise<AttendanceRecord[]> => {
      if (!userId) return []
      try {
        if (!formal) {
          return localDb
            .getAttendance()
            .filter((a) => a.userId === userId)
            .sort((a, b) => b.clockInAt.localeCompare(a.clockInAt))
        }
        requireConnection()
        return await supabaseRepos.listAttendance(userId)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法讀取出勤紀錄'))
      }
    },
  })

  const canApproveCorrections =
    Boolean(user) &&
    hasPermission(
      permissionRoleOf(user!),
      PERMISSIONS.ATTENDANCE_CORRECT_APPROVE,
    )

  const correctionsQuery = useQuery({
    queryKey: attendanceKeys.corrections(userId ?? 'anon'),
    enabled: Boolean(userId && user),
    queryFn: async (): Promise<AttendanceCorrection[]> => {
      if (!user) return []
      try {
        if (formal) return await supabaseRepos.listAttendanceCorrections(user)
        const all = localDb.getAttendanceCorrections()
        if (canApproveCorrections) {
          return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        }
        return all
          .filter((c) => c.userId === user.id)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入補打卡申請'))
      }
    },
  })

  const pendingCorrectionsQuery = useQuery({
    queryKey: attendanceKeys.pendingCorrections,
    enabled: Boolean(userId && user && canApproveCorrections),
    queryFn: async (): Promise<AttendanceCorrection[]> => {
      if (!user) return []
      try {
        if (formal) {
          return await supabaseRepos.listPendingAttendanceCorrections(user)
        }
        return localDb
          .getAttendanceCorrections()
          .filter(
            (c) =>
              c.status === 'pending' &&
              (c.userId !== user.id ||
                canSelfApprove(permissionRoleOf(user))),
          )
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入待核准補打卡'))
      }
    },
  })

  const invalidate = () => {
    if (!userId) return
    void queryClient.invalidateQueries({ queryKey: attendanceKeys.open(userId) })
    void queryClient.invalidateQueries({ queryKey: attendanceKeys.history(userId) })
    void queryClient.invalidateQueries({ queryKey: attendanceKeys.all })
    void queryClient.invalidateQueries({ queryKey: ['team'] })
    void queryClient.invalidateQueries({ queryKey: noticeKeys.all })
  }

  const clockIn = useMutation({
    mutationFn: async () => {
      if (!userId) throw new Error('尚未登入')
      return runOnlineOperation(async assertConnected => {
      const position = await getAddressPosition()
      try {
        assertConnected()
        if (formal) {
          return await supabaseRepos.clockIn({
            userId,
            latitude: position.latitude,
            longitude: position.longitude,
            locationLabel: position.label,
            locationAddress: position.address,
            assertConnected,
          })
        }
        const localUser = localDb.getUser(userId)
        const record: AttendanceRecord = {
          id: `att-${crypto.randomUUID()}`,
          organizationId: localUser?.organizationId ?? localDb.orgId,
          userId,
          status: 'clocked_in',
          clockInAt: new Date().toISOString(),
          latitude: position.latitude,
          longitude: position.longitude,
          locationAddress: position.address,
        }
        localDb.saveAttendance(record)
        localDb.saveLocationCheckin({
          id: `loc-${crypto.randomUUID()}`,
          organizationId: record.organizationId,
          userId,
          recordedAt: record.clockInAt,
          source: 'web_gps',
          label: position.label,
          address: position.address,
          latitude: position.latitude,
          longitude: position.longitude,
          attendanceId: record.id,
        })
        return record
      } catch (e) {
        throw new Error(toUserMessage(e, '上班打卡失敗'))
      }
      })
    },
    onSuccess: invalidate,
  })

  const clockOut = useMutation({
    mutationFn: async () => {
      if (!userId) throw new Error('尚未登入')
      return runOnlineOperation(async assertConnected => {
        const position = await getAddressPosition()
        try {
          assertConnected()
          if (formal) {
            return await supabaseRepos.clockOut({
              userId,
              latitude: position.latitude,
              longitude: position.longitude,
              locationLabel: position.label,
              locationAddress: position.address,
              assertConnected,
            })
          }
          const open = localDb.getOpenAttendance(userId)
          if (!open) throw new Error('目前沒有進行中的班次')
          const closed = {
            ...open,
            status: 'clocked_out' as const,
            clockOutAt: new Date().toISOString(),
            locationAddress: position.address,
          }
          localDb.saveLocationCheckin({
            id: `loc-${crypto.randomUUID()}`,
            organizationId: open.organizationId,
            userId,
            recordedAt: closed.clockOutAt,
            source: 'web_gps',
            label: position.label,
            address: position.address,
            latitude: position.latitude,
            longitude: position.longitude,
            attendanceId: open.id,
          })
          localDb.saveAttendance(closed)
          return closed
        } catch (e) {
          throw new Error(toUserMessage(e, '下班打卡失敗'))
        }
      })
    },
    onSuccess: invalidate,
  })

  const assignSite = useMutation({
    mutationFn: async (input: { siteId: string; jobType?: JobType | string }) => {
      if (!userId) throw new Error('尚未登入')
      const siteId = input.siteId
      const jobType = (input.jobType as JobType | undefined) ?? 'project'
      try {
        requireConnection()
        if (formal) return await supabaseRepos.assignSite(userId, siteId)
        const open = localDb.getOpenAttendance(userId)
        if (!open) throw new Error('請先上班再選擇工地')
        const updated = { ...open, siteId, jobType }
        localDb.saveAttendance(updated)
        const siteName =
          localDb.getSites().find((s) => s.id === siteId)?.name ?? null
        localDb.saveLocationCheckin({
          id: `loc-${crypto.randomUUID()}`,
          organizationId: open.organizationId,
          userId,
          recordedAt: new Date().toISOString(),
          source: 'attendance_site',
          siteId,
          siteName,
          label: siteName,
          attendanceId: open.id,
        })
        return updated
      } catch (e) {
        throw new Error(toUserMessage(e, '無法更新目前工地'))
      }
    },
    onSuccess: invalidate,
  })

  const applyCorrection = useMutation({
    mutationFn: async (input: {
      clientOperationId?: string | null
      attendanceId?: string | null
      proposedClockInAt: string
      proposedClockOutAt?: string | null
      proposedSiteId?: string | null
      reason: string
    }) => {
      if (!userId || !user) throw new Error('尚未登入')
      try {
        requireConnection()
        if (formal) {
          return await supabaseRepos.applyAttendanceCorrection(user, input)
        }
        return localDb.applyAttendanceCorrection({
          userId,
          ...input,
        })
      } catch (e) {
        throw new Error(toUserMessage(e, '補打卡申請失敗'))
      }
    },
    onSuccess: invalidate,
  })

  const approveCorrection = useMutation({
    mutationFn: async (correctionId: string) => {
      if (!user) throw new Error('尚未登入')
      try {
        requireConnection()
        if (formal) {
          return await supabaseRepos.approveAttendanceCorrection(user, correctionId)
        }
        return localDb.approveAttendanceCorrection({
          correctionId,
          actorId: user.id,
        })
      } catch (e) {
        throw new Error(toUserMessage(e, '核准補打卡失敗'))
      }
    },
    onSuccess: invalidate,
  })

  const rejectCorrection = useMutation({
    mutationFn: async (input: { correctionId: string; reason: string }) => {
      if (!user) throw new Error('尚未登入')
      try {
        requireConnection()
        if (formal) {
          return await supabaseRepos.rejectAttendanceCorrection(
            user,
            input.correctionId,
            input.reason,
          )
        }
        return localDb.rejectAttendanceCorrection({
          correctionId: input.correctionId,
          actorId: user.id,
          reason: input.reason,
        })
      } catch (e) {
        throw new Error(toUserMessage(e, '駁回補打卡失敗'))
      }
    },
    onSuccess: invalidate,
  })

  return {
    openShift: activeRecord ? { ...activeRecord, locationAddress: formal ? addressQuery.data : activeRecord.locationAddress } : null,
    isLoadingAddress: addressQuery.isLoading,
    addressError: addressQuery.error,
    isRefreshing: openQuery.isFetching,
    refreshStatus: openQuery.refetch,
    isLoadingHistory: historyQuery.isLoading,
    historyError: historyQuery.error,
    history: historyQuery.data ?? [],
    corrections: correctionsQuery.data ?? [],
    isLoadingCorrections: correctionsQuery.isLoading,
    correctionsError: correctionsQuery.error,
    pendingCorrections: pendingCorrectionsQuery.data ?? [],
    canApproveCorrections,
    isLoading: openQuery.isLoading,
    error: openQuery.error,
    clockIn: clockIn.mutateAsync,
    clockOut: clockOut.mutateAsync,
    assignSite: assignSite.mutateAsync,
    applyCorrection: applyCorrection.mutateAsync,
    approveCorrection: approveCorrection.mutateAsync,
    rejectCorrection: rejectCorrection.mutateAsync,
    isClockingIn: clockIn.isPending,
    isClockingOut: clockOut.isPending,
    isAssigningSite: assignSite.isPending,
    isApplyingCorrection: applyCorrection.isPending,
    applyCorrectionError: applyCorrection.error,
    isApprovingCorrection: approveCorrection.isPending,
    approveCorrectionError: approveCorrection.error,
    isRejectingCorrection: rejectCorrection.isPending,
    rejectCorrectionError: rejectCorrection.error,
  }
}
