import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ProjectKind, ProjectStatus } from '@/domain/types'
import { isFormalMode } from '@/lib/dataMode'
import { toUserMessage } from '@/lib/errors'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { useUser } from '@/hooks/useUser'

export const siteKeys = {
  all: ['sites'] as const,
  list: () => [...siteKeys.all, 'list'] as const,
  detail: (id: string) => [...siteKeys.all, 'detail', id] as const,
}

export function useSites(options: { enabled?: boolean } = {}) {
  const queryClient = useQueryClient()
  const formal = isFormalMode()
  const { user } = useUser()

  const listQuery = useQuery({
    queryKey: siteKeys.list(),
    enabled: options.enabled ?? true,
    queryFn: async () => {
      try {
        return await supabaseRepos.listSites(user ?? undefined)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入工地列表'))
      }
    },
  })

  const createMutation = useMutation({
    mutationFn: async (input: {
      name: string
      kind: ProjectKind
      address?: string
      customerName?: string
      warrantyUntil?: string | null
    }) => {
      if (!user) throw new Error('尚未登入')
      try {
        return await supabaseRepos.createSite(user!, input)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法建立工地'))
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: siteKeys.all })
    },
  })

  const detailsMutation = useMutation({
    mutationFn: async (input: { siteId: string; name: string; customerName: string; address: string }) => {
      if (!formal || !user) throw new Error('請登入正式系統後編輯工地')
      return supabaseRepos.updateSiteDetails(user, input.siteId, input)
    },
    onSuccess: (site) => {
      queryClient.setQueryData(siteKeys.detail(site.id), site)
      void queryClient.invalidateQueries({ queryKey: siteKeys.all })
    },
  })

  const warrantyMutation = useMutation({
    mutationFn: async (input: { siteId: string; warrantyUntil: string | null }) => {
      if (!formal || !user) throw new Error('正式模式才能更新保固')
      return supabaseRepos.updateSiteWarranty(user, input.siteId, input.warrantyUntil)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: siteKeys.all })
    },
  })

  const statusMutation = useMutation({
    mutationFn: async (input: { siteId: string; status: ProjectStatus }) => {
      if (!user) throw new Error('尚未登入')
      try {
        return await supabaseRepos.updateSiteStatus(user, input.siteId, input.status)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法更新工地狀態'))
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: siteKeys.all })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async (siteId: string) => {
      if (!user) throw new Error('尚未登入')
      try {
        await supabaseRepos.deleteSite(user, siteId)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法刪除工地'))
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: siteKeys.all })
    },
  })

  async function getSiteDeleteImpact(siteId: string) {
    if (!user) throw new Error('尚未登入')
    return supabaseRepos.getSiteDeleteImpact(user, siteId)
  }

  return {
    sites: listQuery.data ?? [],
    isLoading: listQuery.isLoading,
    error: listQuery.error,
    createSite: createMutation.mutateAsync,
    isCreating: createMutation.isPending,
    createError: createMutation.error,
    updateSiteDetails: detailsMutation.mutateAsync,
    isUpdatingDetails: detailsMutation.isPending,
    updateWarranty: warrantyMutation.mutateAsync,
    isUpdatingWarranty: warrantyMutation.isPending,
    updateSiteStatus: statusMutation.mutateAsync,
    isUpdatingStatus: statusMutation.isPending,
    statusError: statusMutation.error,
    deleteSite: deleteMutation.mutateAsync,
    isDeletingSite: deleteMutation.isPending,
    deleteSiteError: deleteMutation.error,
    getSiteDeleteImpact,
  }
}

export function useSite(id: string | undefined) {
  const { user } = useUser()
  return useQuery({
    queryKey: siteKeys.detail(id ?? 'missing'),
    enabled: Boolean(id),
    queryFn: async () => {
      if (!id) return null
      try {
        return await supabaseRepos.getSite(id, user ?? undefined)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入工地'))
      }
    },
  })
}
