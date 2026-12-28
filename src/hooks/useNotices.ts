import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toUserMessage } from '@/lib/errors'
import { isBrowserOnline } from '@/lib/connectivity'
import { supabaseRepos } from '@/lib/supabaseRepos'

export const noticeKeys = {
  all: ['notices'] as const,
  list: (userId: string) => [...noticeKeys.all, userId] as const,
}

export function useNotices(userId: string | undefined) {
  const queryClient = useQueryClient()

  const listQuery = useQuery({
    queryKey: noticeKeys.list(userId ?? 'anon'),
    enabled: Boolean(userId),
    queryFn: async () => {
      if (!userId) return []
      try {
        return await supabaseRepos.listNotices(userId)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法載入通知'))
      }
    },
  })

  const invalidate = () => {
    if (!userId) return
    void queryClient.invalidateQueries({ queryKey: noticeKeys.list(userId) })
  }

  const markRead = useMutation({
    mutationFn: async (id: string) => {
      try {
        await supabaseRepos.markNoticeRead(id)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法標記已讀'))
      }
    },
    onSuccess: invalidate,
  })

  const complete = useMutation({
    mutationFn: async (id: string) => {
      try {
        await supabaseRepos.completeNotice(id)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法完成待辦'))
      }
    },
    onSuccess: invalidate,
  })

  const remove = useMutation({
    mutationFn: async (id: string) => {
      if (!userId) throw new Error('尚未登入')
      try {
        if (!isBrowserOnline()) throw new Error('目前網路未連線，請重新連線後再刪除')
        await supabaseRepos.deleteNotice(userId, id)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法刪除通知'))
      }
    },
    onSuccess: invalidate,
  })

  const clearRead = useMutation({
    mutationFn: async () => {
      if (!userId) throw new Error('尚未登入')
      try {
        if (!isBrowserOnline()) throw new Error('目前網路未連線，請重新連線後再刪除')
        return await supabaseRepos.clearReadNotices(userId)
      } catch (e) {
        throw new Error(toUserMessage(e, '無法清除已讀通知'))
      }
    },
    onSuccess: invalidate,
  })

  const notices = listQuery.data ?? []
  return {
    notices,
    todos: notices.filter((n) => n.kind === 'todo' && n.status === 'open'),
    unreadCount: notices.filter((n) => n.unread).length,
    readCount: notices.filter((n) => !n.unread).length,
    isLoading: listQuery.isLoading,
    error: listQuery.error,
    refetch: listQuery.refetch,
    markRead: markRead.mutateAsync,
    complete: complete.mutateAsync,
    deleteNotice: remove.mutateAsync,
    clearReadNotices: clearRead.mutateAsync,
    isClearingRead: clearRead.isPending,
    isDeleting: remove.isPending,
  }
}
