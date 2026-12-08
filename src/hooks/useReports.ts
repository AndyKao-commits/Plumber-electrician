import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isFormalMode } from '@/lib/dataMode'
import { toUserMessage } from '@/lib/errors'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { supabaseRepos } from '@/lib/supabaseRepos'

export const reportKeys = {
  all: ['reports'] as const,
  list: (siteId?: string) => [...reportKeys.all, 'list', siteId ?? 'all'] as const,
}

export function useReports(siteId?: string) {
  const queryClient = useQueryClient()
  const formal = isFormalMode()

  const listQuery = useQuery({
    queryKey: reportKeys.list(siteId),
    enabled: formal,
    queryFn: async () => supabaseRepos.listConstructionReports(siteId),
  })

  const createMutation = useMutation({
    networkMode: 'always',
    mutationFn: async (input: {
      siteId: string
      body?: string
      photoUploadId?: string | null
    }) => {
      const report = await runOnlineOperation(assertConnected =>
        supabaseRepos.createConstructionReport({ ...input, assertConnected }),
      )
      return { queued: false as const, report }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reportKeys.all })
      void queryClient.invalidateQueries({ queryKey: ['photos'] })
    },
  })

  const deleteMutation = useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: async (input: {
      reportId: string
      confirm: (hasPhoto: boolean) => boolean
    }) => runOnlineOperation(async assertConnected => {
      const preview = await supabaseRepos.getConstructionReportDeletePreview(input.reportId, assertConnected)
      if (!input.confirm(preview.photoPreserved)) return null
      await supabaseRepos.deleteConstructionReportConfirmed(input.reportId, preview, assertConnected)
      return preview
    }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: reportKeys.all })
      void queryClient.invalidateQueries({ queryKey: ['photos'] })
    },
  })

  return {
    reports: listQuery.data ?? [],
    isLoading: listQuery.isLoading,
    error: listQuery.error ? new Error(toUserMessage(listQuery.error)) : null,
    deleteReport: deleteMutation.mutateAsync,
    isDeleting: deleteMutation.isPending,
    createReport: createMutation.mutateAsync,
    isCreating: createMutation.isPending,
    createError: createMutation.error
      ? new Error(toUserMessage(createMutation.error))
      : null,
  }
}
