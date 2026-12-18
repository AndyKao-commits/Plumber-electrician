import { useQuery } from '@tanstack/react-query'
import { supabaseRepos } from '@/lib/supabaseRepos'
import type { AppUser } from '@/domain/types'

export function useWorkspaceMemberships(user: AppUser | null, formal: boolean) {
  return useQuery({
    queryKey:['workspace-memberships',user?.id,user?.organizationId],
    enabled:Boolean(formal && user),
    queryFn:()=>supabaseRepos.listOwnWorkspaceMemberships(user!),
    staleTime:0,
  })
}
