import { useQuery } from '@tanstack/react-query'
import type { AppUser } from '@/domain/types'
import { supabaseRepos } from '@/lib/supabaseRepos'

export function useWorkspaceOrganization(user: AppUser | null, formal: boolean) {
  return useQuery({
    queryKey: ['organization', user?.organizationId],
    enabled: Boolean(user && formal),
    queryFn: async () => {
      if (!user) throw new Error('尚未登入')
      if (!formal) throw new Error('系統連線設定異常')
      const organization=await supabaseRepos.getCurrentOrganization()
      if (organization.id !== user.organizationId) throw new Error('團隊身分已變更，請重新登入')
      return organization
    },
  })
}
