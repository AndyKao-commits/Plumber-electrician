import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AppUser } from '@/domain/types'
import { supabase } from '@/lib/supabase'
import { toUserMessage } from '@/lib/errors'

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

  return {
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
