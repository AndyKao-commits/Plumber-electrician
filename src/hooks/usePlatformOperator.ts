import { useQuery } from '@tanstack/react-query'
import type { AppUser } from '@/domain/types'
import { supabase } from '@/lib/supabase'
import { isFormalMode } from '@/lib/dataMode'
import { isBossLike } from '@/domain/roleGroups'
export function usePlatformOperator(user:AppUser|null) {
  const formal=isFormalMode()
  const query=useQuery({
    queryKey:['platform-operator',user?.id,user?.organizationId],
    enabled:!!user&&formal&&!!supabase&&isBossLike(user),
    queryFn:async()=>{
      const {data,error}=await supabase!.rpc('workspace_platform_operator')
      if(error) throw error
      return data===true
    },
    staleTime:0, retry:false,
  })
  // Local visual preview remains interactive; formal access is server-checked.
  if(!formal) return {allowed:isBossLike(user),loading:false}
  return {allowed:query.data===true&&!query.isError,loading:query.isLoading}
}
