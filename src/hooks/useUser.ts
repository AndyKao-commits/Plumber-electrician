import { stopPhoneNotificationsOnLogout } from '@/lib/phoneNotifications'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { clearPostLoginRedirect } from '@/components/RequireAuth'
import type { CandidateMfaInput } from '@/lib/candidateMfa'
import type { AppUser } from '@/domain/types'
import { isFormalMode } from '@/lib/dataMode'
import { toUserMessage } from '@/lib/errors'
import { clearRememberedLiffSession } from '@/lib/supabase'
import { supabaseRepos } from '@/lib/supabaseRepos'

export const userKeys = {
  all: ['user'] as const,
  me: () => [...userKeys.all, 'me'] as const,
  directory: () => [...userKeys.all, 'directory'] as const,
}

async function fetchCurrentUser(): Promise<AppUser | null> {
  if (!isFormalMode()) throw new Error('系統連線設定異常')
  return supabaseRepos.getCurrentUser()
}

export function useUser() {
  const queryClient = useQueryClient()
  const formal = isFormalMode()

  const userQuery = useQuery({
    queryKey: userKeys.me(),
    queryFn: fetchCurrentUser,
  })

  const loginPassword = useMutation({
    mutationFn: async (input: { account: string; password: string; mfa?: CandidateMfaInput; rejoinCode?: string }) => {
      if (!formal) throw new Error('系統連線設定異常')
      return supabaseRepos.signIn(input.account, input.password, input.mfa, input.rejoinCode)
    },
    onSuccess: async (user) => {
      await queryClient.cancelQueries()
      queryClient.removeQueries({predicate:q=>!(q.queryKey[0]==='user' && q.queryKey[1]==='me')})
      queryClient.setQueryData(userKeys.me(), user)
    },
  })

  const signUpMutation = useMutation({
    mutationFn: async (input: {
      name: string
      account: string
      password: string
      organizationName?: string | null
    }) => {
      if (!formal) throw new Error('系統連線設定異常')
      return supabaseRepos.signUp(input)
    },
    onSuccess: async (user) => {
      await queryClient.cancelQueries()
      queryClient.removeQueries({predicate:q=>!(q.queryKey[0]==='user' && q.queryKey[1]==='me')})
      queryClient.setQueryData(userKeys.me(), user)
    },
  })

  const logoutMutation = useMutation({
    mutationFn: async () => {
      clearPostLoginRedirect()
      if (formal) {
        await stopPhoneNotificationsOnLogout()
        await supabaseRepos.signOut()
        clearRememberedLiffSession()
      }
    },
    onSuccess: () => {
      queryClient.clear()
      queryClient.setQueryData(userKeys.me(), null)
    },
  })

  const bindLineMutation = useMutation({
    mutationFn: async (lineUserId: string | null) => {
      if (!formal) throw new Error('系統連線設定異常')
      return supabaseRepos.bindLineUserId(lineUserId)
    },
    onSuccess: (user) => queryClient.setQueryData(userKeys.me(), user),
  })

  const createLineBindCodeMutation = useMutation({
    mutationFn: async () => {
      if (!formal) throw new Error('系統連線設定異常')
      return supabaseRepos.createLineBindCode()
    },
  })

  return {
    user: userQuery.data ?? null,
    isLoading: userQuery.isLoading,
    isError: userQuery.isError,
    error: userQuery.error,
    refetch: userQuery.refetch,
    loginWithPassword: loginPassword.mutateAsync,
    passwordLoginError: loginPassword.error
      ? new Error(toUserMessage(loginPassword.error))
      : null,
    signUp: signUpMutation.mutateAsync,
    signUpError: signUpMutation.error
      ? new Error(toUserMessage(signUpMutation.error))
      : null,
    isSigningUp: signUpMutation.isPending,
    isLoggingIn: loginPassword.isPending,
    logout: logoutMutation.mutateAsync,
    isLoggingOut: logoutMutation.isPending,
    bindLineUserId: bindLineMutation.mutateAsync,
    isBindingLine: bindLineMutation.isPending,
    bindLineError: bindLineMutation.error
      ? new Error(toUserMessage(bindLineMutation.error))
      : null,
    createLineBindCode: createLineBindCodeMutation.mutateAsync,
    isCreatingLineBindCode: createLineBindCodeMutation.isPending,
    createLineBindCodeError: createLineBindCodeMutation.error
      ? new Error(toUserMessage(createLineBindCodeMutation.error))
      : null,
    isFormalMode: formal,
  }
}
