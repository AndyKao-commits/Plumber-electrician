import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AppUser } from '@/domain/types'
import { supabase } from '@/lib/supabase'
import { toUserMessage } from '@/lib/errors'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { isBossLike } from '@/domain/roleGroups'
import { requireUuid } from '@/lib/ids'

export interface TemporaryLocation {
  id: string
  name: string
  isActive: boolean
  mergedIntoSiteId: string | null
}

const keys = {
  all: ['temporary-locations'] as const,
}

function sb() {
  if (!supabase) throw new Error('尚未設定 Supabase')
  return supabase
}

export function useTemporaryLocations(
  user: AppUser | null | undefined,
  options: { includeInactive?: boolean; includeMerged?: boolean } = {},
) {
  const queryClient = useQueryClient()
  const includeInactive = Boolean(options.includeInactive)
  const includeMerged = Boolean(options.includeMerged)

  const query = useQuery({
    queryKey: [
      ...keys.all,
      user?.organizationId,
      includeInactive,
      includeMerged,
    ],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      let q = sb()
        .from('temporary_locations')
        .select('id, name, is_active, merged_into_site_id')
        .eq('organization_id', user!.organizationId)
        .order('name', { ascending: true })
      if (!includeInactive) q = q.eq('is_active', true)
      if (!includeMerged) q = q.is('merged_into_site_id', null)
      const { data, error } = await q
      if (error) throw new Error(toUserMessage(error, '無法載入暫存地點'))
      return (data ?? []).map((row) => ({
        id: String(row.id),
        name: String(row.name),
        isActive: Boolean(row.is_active),
        mergedIntoSiteId: row.merged_into_site_id
          ? String(row.merged_into_site_id)
          : null,
      }))
    },
  })

  const upsert = useMutation({
    mutationFn: async (name: string) => {
      if (!user) throw new Error('尚未登入')
      const trimmed = name.trim()
      if (!trimmed) throw new Error('請輸入地點名稱')
      const { data, error } = await sb().rpc('upsert_temporary_location', {
        p_name: trimmed,
      })
      if (error) throw new Error(toUserMessage(error, '無法建立暫存地點'))
      const rows = (Array.isArray(data) ? data : data ? [data] : []) as Array<{
        id?: unknown
        name?: unknown
        is_active?: unknown
        merged_into_site_id?: unknown
      }>
      const row = rows[0]
      if (!row?.id) throw new Error('無法取得暫存地點')
      return {
        id: String(row.id),
        name: String(row.name ?? ''),
        isActive: Boolean(row.is_active),
        mergedIntoSiteId: row.merged_into_site_id
          ? String(row.merged_into_site_id)
          : null,
      } satisfies TemporaryLocation
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.all })
    },
  })

  const manage = useMutation({
    mutationFn: async (input: {
      id: string
      name?: string | null
      isActive?: boolean | null
    }) => {
      if (!user) throw new Error('尚未登入')
      const { data, error } = await sb().rpc('manage_temporary_location', {
        p_temporary_location_id: input.id,
        p_name: input.name === undefined ? null : input.name,
        p_is_active:
          input.isActive === undefined ? null : Boolean(input.isActive),
      })
      if (error) throw new Error(toUserMessage(error, '無法更新暫存地點'))
      const rows = (Array.isArray(data) ? data : data ? [data] : []) as Array<{
        id?: unknown
        name?: unknown
        is_active?: unknown
        merged_into_site_id?: unknown
      }>
      const row = rows[0]
      if (!row?.id) throw new Error('無法取得更新後的暫存地點')
      return {
        id: String(row.id),
        name: String(row.name ?? ''),
        isActive: Boolean(row.is_active),
        mergedIntoSiteId: row.merged_into_site_id
          ? String(row.merged_into_site_id)
          : null,
      } satisfies TemporaryLocation
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.all })
    },
  })

  const merge = useMutation({
    mutationFn: async (input: {
      temporaryLocationId: string
      siteId: string
    }) => {
      if (!user) throw new Error('尚未登入')
      const { data, error } = await sb().rpc(
        'merge_temporary_location_into_site',
        {
          p_temporary_location_id: input.temporaryLocationId,
          p_site_id: input.siteId,
        },
      )
      if (error) throw new Error(toUserMessage(error, '無法合併暫存地點'))
      if (!data || typeof data !== 'object' || Array.isArray(data)) return null
      const row = data as Record<string, unknown>
      return {
        temporaryLocationName:
          typeof row.temporaryLocationName === 'string'
            ? row.temporaryLocationName
            : undefined,
        siteName: typeof row.siteName === 'string' ? row.siteName : undefined,
        expenseCount:
          typeof row.expenseCount === 'number' ? row.expenseCount : undefined,
        receiptCount:
          typeof row.receiptCount === 'number' ? row.receiptCount : undefined,
        advanceCount:
          typeof row.advanceCount === 'number' ? row.advanceCount : undefined,
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.all })
      void queryClient.invalidateQueries({ queryKey: ['field-finance'] })
      void queryClient.invalidateQueries({ queryKey: ['sites'] })
    },
  })

  async function deleteTemporaryLocation(id: string, confirm: (message: string) => boolean) {
    if (!user || !isBossLike(user)) throw new Error('無權刪除暫存地點')
    const locationId = requireUuid(id, '暫存地點')
    return runOnlineOperation(async assertConnected => {
      const { data, error } = await sb().rpc('get_temporary_location_delete_preview', { p_id: locationId })
      if (error) throw new Error(toUserMessage(error, '無法預覽暫存地點關聯'))
      const preview = data as Record<string, unknown> | null
      if (!preview || preview.id !== locationId || typeof preview.name !== 'string' ||
          typeof preview.revision !== 'string' || !/^[a-f0-9]{32}$/.test(preview.revision) ||
          !['expenseCount','receiptCount','advanceCount','attachmentCount'].every(key => typeof preview[key] === 'number' && Number.isSafeInteger(preview[key]) && Number(preview[key]) >= 0)) {
        throw new Error('無法確認刪除範圍，請重新整理')
      }
      assertConnected()
      if (!confirm(`永久刪除「${preview.name}」？\n支出 ${preview.expenseCount} 筆、收款 ${preview.receiptCount} 筆、代墊 ${preview.advanceCount} 筆（含核銷關聯）、相關附件 ${preview.attachmentCount} 個。\n專屬資料及附件會一起刪除，共用附件保留。此操作無法復原。`)) return null
      assertConnected()
      const result = await sb().rpc('delete_temporary_location_confirmed', { p_id: locationId, p_preview: preview })
      if (result.error) throw new Error(toUserMessage(result.error, '無法刪除暫存地點'))
      const deleted = result.data as Record<string, unknown> | null
      void queryClient.invalidateQueries({ queryKey: keys.all })
      void queryClient.invalidateQueries({ queryKey: ['field-finance'] })
      void queryClient.invalidateQueries({ queryKey: ['sites'] })
      void queryClient.invalidateQueries({ queryKey: ['photos'] })
      if (!deleted || deleted.id !== locationId || typeof deleted.storage_pending !== 'number' ||
          !Number.isSafeInteger(deleted.storage_pending) || deleted.storage_pending < 0) {
        throw new Error('刪除結果尚未確認，請重新整理核對')
      }
      if (deleted.storage_pending > 0) {
        try {
          await supabaseRepos.confirmSiteMediaCleanup(locationId, assertConnected)
        } catch {
          return { storagePending: true }
        }
      }
      return { storagePending: false }
    })
  }

  return {
    deleteTemporaryLocation,
    temporaryLocations: query.data ?? [],
    isLoadingTemporaryLocations: query.isLoading,
    temporaryLocationsError: query.error,
    upsertTemporaryLocation: upsert.mutateAsync,
    isUpsertingTemporaryLocation: upsert.isPending,
    upsertTemporaryLocationError: upsert.error,
    updateTemporaryLocation: manage.mutateAsync,
    isUpdatingTemporaryLocation: manage.isPending,
    updateTemporaryLocationError: manage.error,
    mergeTemporaryLocation: merge.mutateAsync,
    isMergingTemporaryLocation: merge.isPending,
    mergeTemporaryLocationError: merge.error,
  }
}
