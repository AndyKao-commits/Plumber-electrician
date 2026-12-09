import { MutationCache, onlineManager, QueryClient } from '@tanstack/react-query'

/** A query that also performs a business write must never pause or auto-retry. */
export const writeBearingQueryOptions = {
  networkMode: 'always', retry: false, retryOnMount: false,
  refetchOnReconnect: false, refetchOnWindowFocus: false,
} as const

export const queryClient = new QueryClient({
  mutationCache: new MutationCache({
    onMutate: () => {
      if (!onlineManager.isOnline() || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        throw new Error('目前網路未連線，請重新連線後再操作')
      }
    },
  }),
  defaultOptions: {
    // Never pause writes for later replay when connectivity is restored.
    mutations: {
      networkMode: 'always',
      retry: false,
    },
    queries: {
      staleTime: 30_000,
      gcTime: 1000 * 60 * 30,
      retry: 1,
      refetchOnWindowFocus: true,
    },
  },
})
