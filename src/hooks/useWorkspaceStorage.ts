import { useQuery } from '@tanstack/react-query'
import type { AppUser } from '@/domain/types'
import { getTeamStorageUsage, readPersonalCover } from '@/lib/workspaceStorage'

export function useTeamStorageUsage(user: AppUser|null,formal: boolean) {
  return useQuery({
    queryKey:['workspace-storage',user?.id,user?.organizationId],
    enabled:Boolean(formal&&user),
    queryFn:()=>getTeamStorageUsage(user!),
    staleTime:15_000,
    retry:false,
  })
}
export const personalCoverKey=(userId?:string)=>['personal-workspace-cover',userId] as const
export function usePersonalCover(userId?:string) {
  return useQuery({
    queryKey:personalCoverKey(userId),
    enabled:Boolean(userId),
    queryFn:()=>readPersonalCover(userId!),
    staleTime:60_000,
    retry:false,
  })
}
