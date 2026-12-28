import { parseOwnMemberships, type OwnWorkspaceMembership } from '@/domain/workspaceIdentity'
import { assertCanExportQuote } from '@/domain/permissions'
import { permissionRoleOf } from '@/domain/roleGroups'
import type { AppUser } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { sb } from './client'
import type { RepositoryContext } from './context'

export const teamsRepos = {
  async getQuoteOrganizationName(organizationId: string): Promise<string> {
    const user = await this.getCurrentUser()
    if (!user || user.organizationId !== organizationId) {
      throw new AppError('無權讀取此報價的公司資料')
    }
    assertCanExportQuote(permissionRoleOf(user))
    const { data, error } = await sb().from('organizations').select('name').eq('id', organizationId).single()
    if (error || !data?.name?.trim()) throw new AppError('無法確認報價公司名稱，請稍後再試')
    return data.name.trim()
  },

  async getCurrentOrganization(): Promise<{ id: string; name: string }> {
    const me = await this.getCurrentUser()
    if (!me) throw new AppError('尚未登入')
    const { data, error } = await sb()
      .from('organizations')
      .select('id, name')
      .eq('id', me.organizationId)
      .single()
    if (error || !data) throw new AppError(toUserMessage(error, '無法讀取團隊名稱'))
    return { id: String(data.id), name: String(data.name ?? '').trim() || '未命名團隊' }
  },

  async listOwnWorkspaceMemberships(actor: AppUser): Promise<OwnWorkspaceMembership[]> {
    const me = await this.getCurrentUser()
    if (!me || me.id !== actor.id || me.organizationId !== actor.organizationId) throw new AppError('無法確認目前帳號')
    // Read only the authenticated account's memberships, including names of joined teams.
    // This does not alter the active organization or grant access to its business records.
    const { data, error } = await sb().rpc('list_my_workspaces')
    if (error) throw new AppError(toUserMessage(error,'無法讀取團隊清單'))
    return parseOwnMemberships(data, me.id)
  },

  async renameCurrentOrganization(name: string): Promise<{ id: string; name: string }> {
    const normalized = name.replace(/\s+/g, ' ').trim()
    if (normalized.length < 2 || normalized.length > 50) {
      throw new AppError('團隊名稱請填寫 2～50 個字')
    }
    const { data, error } = await sb().rpc('rename_current_organization', {
      p_name: normalized,
    })
    if (error || !data) throw new AppError(toUserMessage(error, '無法更新團隊名稱'))
    return { id: String(data.id), name: String(data.name ?? normalized).trim() }
  },
} satisfies ThisType<Pick<RepositoryContext, 'getCurrentUser'>>
