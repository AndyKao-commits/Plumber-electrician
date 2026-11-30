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

export function useTemporaryLocations(user: AppUser | null | undefined) {
  const queryClient = useQueryClient()

  const query = useQuery({
    queryKey: [...keys.all, user?.organizationId],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await sb()
        .from('temporary_locations')
        .select('id, name, is_active, merged_into_site_id')
        .eq('organization_id', user!.organizationId)
        .eq('is_active', true)
        .is('merged_into_site_id', null)
        .order('name', { ascending: true })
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
      const row = Array.isArray(data) ? data[0] : data
      if (!row?.id) throw new Error('無法取得暫存地點')
      return {
        id: String(row.id),
        name: String(row.name),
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
      return data as {
        temporaryLocationName?: string
        siteName?: string
        expenseCount?: number
        receiptCount?: number
        advanceCount?: number
      } | null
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
    mergeTemporaryLocation: merge.mutateAsync,
    isMergingTemporaryLocation: merge.isPending,
    mergeTemporaryLocationError: merge.error,
  }
}
