import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isBossLike } from '@/domain/roleGroups'
import type { AppUser } from '@/domain/types'
import { supabase } from '@/lib/supabase'
import { toUserMessage } from '@/lib/errors'

export interface ExpenseCategory {
  id: string
  name: string
  icon: string | null
  sortOrder: number
  isActive: boolean
}

const expenseCategoryKeys = {
  all: ['expense-categories'] as const,
}

function sb() {
  if (!supabase) throw new Error('尚未設定 Supabase')
  return supabase
}

function mapRow(row: Record<string, unknown>): ExpenseCategory {
  return {
    id: String(row.id),
    name: String(row.name),
    icon: (row.icon as string | null) ?? null,
    sortOrder: Number(row.sort_order ?? 0),
    isActive: Boolean(row.is_active),
  }
}

export function useExpenseCategories(
  user: AppUser | null | undefined,
  options: { includeInactive?: boolean } = {},
) {
  const queryClient = useQueryClient()
  const includeInactive = Boolean(options.includeInactive)
  const query = useQuery({
    queryKey: [...expenseCategoryKeys.all, user?.organizationId, includeInactive],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      let q = sb()
        .from('expense_categories')
        .select('id, name, icon, sort_order, is_active')
        .eq('organization_id', user!.organizationId)
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true })
      if (!includeInactive) q = q.eq('is_active', true)
      const { data, error } = await q
      if (error) throw new Error(toUserMessage(error, '無法載入支出分類'))
      return (data ?? []).map((row) => mapRow(row))
    },
  })

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: expenseCategoryKeys.all })

  const create = useMutation({
    mutationFn: async (input: { name: string; icon?: string | null }) => {
      if (!user || !isBossLike(user)) throw new Error('僅老闆可管理支出分類')
      const name = input.name.trim()
      if (!name) throw new Error('請輸入分類名稱')
      const current = query.data ?? []
      const nextSort = current.reduce((max, x) => Math.max(max, x.sortOrder), 0) + 10
      const { data, error } = await sb()
        .from('expense_categories')
        .insert({
          organization_id: user.organizationId,
          name,
          icon: input.icon?.trim() || null,
          sort_order: nextSort,
          is_active: true,
          created_by: user.id,
        })
        .select('id, name, icon, sort_order, is_active')
        .single()
      if (error) throw new Error(toUserMessage(error, '無法新增支出分類'))
      return mapRow(data)
    },
    onSuccess: invalidate,
  })

  const update = useMutation({
    mutationFn: async (input: {
      id: string
      name?: string
      icon?: string | null
      sortOrder?: number
      isActive?: boolean
    }) => {
      if (!user || !isBossLike(user)) throw new Error('僅老闆可管理支出分類')
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
      if (input.name !== undefined) {
        const name = input.name.trim()
        if (!name) throw new Error('分類名稱不可空白')
        patch.name = name
      }
      if (input.icon !== undefined) patch.icon = input.icon?.trim() || null
      if (input.sortOrder !== undefined) patch.sort_order = input.sortOrder
      if (input.isActive !== undefined) patch.is_active = input.isActive
      const { data, error } = await sb()
        .from('expense_categories')
        .update(patch)
        .eq('id', input.id)
        .eq('organization_id', user.organizationId)
        .select('id, name, icon, sort_order, is_active')
        .single()
      if (error) throw new Error(toUserMessage(error, '無法更新支出分類'))
      return mapRow(data)
    },
    onSuccess: invalidate,
  })

  const swap = useMutation({
    mutationFn: async (input: { first: ExpenseCategory; second: ExpenseCategory }) => {
      if (!user || !isBossLike(user)) throw new Error('僅管理員可管理支出分類')
      const { data, error } = await sb().rpc('swap_expense_category_order_atomic', {
        p_first: input.first.id, p_second: input.second.id,
        p_first_order: input.first.sortOrder, p_second_order: input.second.sortOrder,
      })
      if (error || data !== 2) throw new Error(toUserMessage(error, '分類排序未確認，請重新整理'))
    },
    onSuccess: invalidate,
  })

  return {
    categories: query.data ?? [],
    isLoading: query.isLoading,
    error: query.error,
    createCategory: create.mutateAsync,
    isCreating: create.isPending,
    createError: create.error,
    updateCategory: update.mutateAsync,
    swapCategoryOrder: swap.mutateAsync,
    isUpdating: update.isPending || swap.isPending,
    updateError: update.error ?? swap.error,
  }
}
