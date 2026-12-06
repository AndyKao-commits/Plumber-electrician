import { QueryClient } from '@tanstack/react-query'

export const queryClient = new QueryClient({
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
