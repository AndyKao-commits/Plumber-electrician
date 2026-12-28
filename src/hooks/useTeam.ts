import { useQuery } from '@tanstack/react-query'
import type { TeamPresence } from '@/domain/types'
import { toUserMessage } from '@/lib/errors'
import { supabaseRepos } from '@/lib/supabaseRepos'

export const teamKeys = {
  all: ['team'] as const,
  today: () => [...teamKeys.all, 'today'] as const,
}

export function useTeam(enabled = true) {

  const query = useQuery({
    queryKey: teamKeys.today(),
    enabled,
    queryFn: async (): Promise<TeamPresence[]> => {
      try {
        return await supabaseRepos.listTeamPresence()
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入今日團隊'))
      }
    },
  })

  return {
    members: query.data ?? [],
    isLoading: query.isLoading,
    error: query.error,
  }
}
