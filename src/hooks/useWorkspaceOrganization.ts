import { useQuery } from '@tanstack/react-query'
import type { AppUser } from '@/domain/types'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { previewOrganizationName, previewTeamsEnabled } from '@/lib/workspacePreviewTeams'

export function useWorkspaceOrganization(user: AppUser | null, formal: boolean) {
  return useQuery({
    queryKey: ['organization', user?.organizationId],
    enabled: Boolean(user && (formal || previewTeamsEnabled)),
    queryFn: async () => {
      if (!user) throw new Error('尚未登入')
      if (!formal) return { id:user.organizationId, name:previewOrganizationName(user.organizationId) }
      const organization=await supabaseRepos.getCurrentOrganization()
      if (organization.id !== user.organizationId) throw new Error('團隊身分已變更，請重新登入')
      return organization
    },
  })
}
