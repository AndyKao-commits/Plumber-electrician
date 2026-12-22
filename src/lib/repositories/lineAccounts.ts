import type { AppUser } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { isCanonicalWorkspaceCandidate } from '@/lib/supabaseConfig'
import { sb } from './client'
import { mapUser } from './profileRows'
import type { RepositoryContext } from './context'

export const lineAccountsRepos = {
  async syncLineRichMenu(): Promise<{ message: string; richMenuId: string }> {
    if (isCanonicalWorkspaceCandidate()) throw new AppError('候選模式不連線正式 LINE 選單')
    const { data, error } = await sb().functions.invoke('line-sync-rich-menu', {
      body: {},
    })
    const body = data as {
      error?: string
      detail?: string
      message?: string
      richMenuId?: string
    } | null
    if (error) {
      const ctx = (error as { context?: Response }).context
      if (ctx && typeof ctx.json === 'function') {
        try {
          const errBody = (await ctx.json()) as { error?: string; detail?: string }
          throw new AppError(
            errBody.error || errBody.detail || '無法同步 LINE 圖文選單',
          )
        } catch (e) {
          if (e instanceof AppError) throw e
        }
      }
      throw new AppError(body?.error || '無法同步 LINE 圖文選單')
    }
    if (!body?.richMenuId) {
      throw new AppError(body?.error || 'LINE 圖文選單同步失敗')
    }
    return {
      message: body.message || 'LINE 圖文選單已同步',
      richMenuId: body.richMenuId,
    }
  },

  async bindLineUserId(lineUserId: string | null): Promise<AppUser> {
    if (isCanonicalWorkspaceCandidate()) throw new AppError('請使用個人中心的雙端確認綁定流程')
    const trimmed = lineUserId?.trim() || null

    if (!trimmed) {
      const { data, error } = await sb().functions.invoke('line-unbind', {
        body: {},
      })
      const body = data as {
        error?: string
        detail?: string
        user?: Parameters<typeof mapUser>[0]
      } | null

      if (error) {
        const ctx = (error as { context?: Response }).context
        if (ctx && typeof ctx.json === 'function') {
          try {
            const errBody = (await ctx.json()) as { error?: string; detail?: string }
            throw new AppError(errBody.error || errBody.detail || '無法解除 LINE 綁定')
          } catch (e) {
            if (e instanceof AppError) throw e
          }
        }
        throw new AppError(body?.error || '無法解除 LINE 綁定')
      }

      if (!body?.user) throw new AppError(body?.error || '無法解除 LINE 綁定')
      return mapUser(body.user)
    }

    const { data: authData, error: authError } = await sb().auth.getUser()
    if (authError) throw new AppError(toUserMessage(authError, '無法讀取登入狀態'))
    if (!authData.user) throw new AppError('尚未登入')

    const { data, error } = await sb()
      .from('profiles')
      .update({ line_user_id: trimmed })
      .eq('id', authData.user.id)
      .select(
        'id, organization_id, name, role, email, phone, pay_type, line_user_id, finance_authorized, created_at',
      )
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法更新 LINE 綁定'))

    try {
      await this.syncLineRichMenu()
    } catch (syncError) {
      console.warn('[line-bind] rich menu sync failed', syncError)
    }

    return mapUser(data)
  },

  async createLineBindCode(): Promise<{ code: string; expiresAt: string }> {
    if (isCanonicalWorkspaceCandidate()) throw new AppError('請使用個人中心的雙端確認綁定流程')
    const { data, error } = await sb().rpc('create_line_bind_code')
    if (error) throw new AppError(toUserMessage(error, '無法產生 LINE 綁定碼'))
    const row = Array.isArray(data) ? data[0] : data
    if (!row?.code) throw new AppError('無法產生 LINE 綁定碼')
    return {
      code: String(row.code),
      expiresAt: String(row.expires_at),
    }
  },
} satisfies ThisType<Pick<RepositoryContext, 'syncLineRichMenu'>>
