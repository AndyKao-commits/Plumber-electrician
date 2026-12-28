import { requireUuid } from '@/lib/ids'
import type { AppUser } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { sb } from './client'
import type { RepositoryContext } from './context'

export const todosRepos = {
  async createManualTodo(input: {
    title: string
    detail?: string
    href?: string | null
  }): Promise<void> {
    const me = await this.getCurrentUser()
    if (!me) throw new AppError('尚未登入')
    const title = input.title.trim()
    if (!title) throw new AppError('請填寫待辦標題')

    const { data, error } = await sb().rpc('create_assigned_todo_atomic', {
      p_assignee: me.id, p_title: title, p_detail: input.detail?.trim() || '', p_href: input.href ?? '/todos',
    })
    if (error || !data) throw new AppError(toUserMessage(error, '無法新增待辦'))
  },

  async createAssignedTodo(
    actor: AppUser,
    input: {
      title: string
      detail?: string
      href?: string | null
      assigneeUserId: string
    },
  ): Promise<void> {
    const title = input.title.trim()
    if (!title) throw new AppError('請填寫待辦標題')
    const assignee = requireUuid(input.assigneeUserId, '指派對象')
    if (!actor.id) throw new AppError('尚未登入')
    const { data, error } = await sb().rpc('create_assigned_todo_atomic', {
      p_assignee: assignee, p_title: title, p_detail: input.detail?.trim() || '', p_href: input.href ?? '/todos',
    })
    if (error || !data) throw new AppError(toUserMessage(error, '無法指派待辦'))
  },
} satisfies ThisType<Pick<RepositoryContext, 'getCurrentUser'>>
