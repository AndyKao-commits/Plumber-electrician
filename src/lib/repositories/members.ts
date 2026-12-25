import { requireUuid } from '@/lib/ids'
import { assertFeature } from '@/domain/featureAccess'
import { isBossLike } from '@/domain/roleGroups'
import { templateToAccessFields, withNormalizedFeatures } from '@/domain/roleGroups'
import { assertAccountStatus, normalizeProfileFields, normalizeProfileName } from '@/domain/profileFields'
import type { AppUser } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { sb } from './client'
import { isCanonicalWorkspaceCandidate } from '@/lib/supabaseConfig'
import { runOnlineOperation } from '@/lib/onlineOperation'
import { PROFILE_SELECT_CORE, PROFILE_SELECT, isPurgedDirectoryMember, mapUser } from './profileRows'

export const membersRepos = {
  /**
   * Only an effective administrator creates a teammate.
   * Legacy uses account as default password; canonical uses a random temporary password.
   */
  async createMemberAccount(
    actor: AppUser,
    input: { name: string; account: string; roleGroupName?: string | null; openingId?: string; recover?: boolean },
  ): Promise<{ user: AppUser; message: string }> {
    const candidate = isCanonicalWorkspaceCandidate()
    if (candidate && (actor.role !== 'boss' || input.roleGroupName != null)) throw new AppError('僅團隊老闆可開通新師傅帳號')
    if (!isBossLike(actor)) throw new AppError('僅管理員可建立新帳號')
    const execute = async (check: () => void) => {
      const { data, error } = await sb().functions.invoke('admin-create-member', {
        body: {
          name: input.name,
          account: input.account,
          roleGroupName: input.roleGroupName ?? null,
          ...(candidate ? { expectedOrganizationId: actor.organizationId, expectedProfileId: actor.id, openingId: input.openingId, recover: input.recover === true } : {}),
        },
      })
      check()
      const body = data as {
        error?: string
        message?: string
        temporaryPassword?: string
        user?: Parameters<typeof mapUser>[0]
      } | null
      if (error) {
        const ctx = (error as { context?: Response }).context
        if (ctx && typeof ctx.json === 'function') {
          try {
            const errBody = (await ctx.json()) as { error?: string }
            if (errBody?.error) throw new AppError(errBody.error)
          } catch (e) {
            if (e instanceof AppError) throw e
          }
        }
        if (body?.error) throw new AppError(body.error)
        throw new AppError(toUserMessage(error, '無法建立帳號'))
      }
      if (!body || body.error) {
        throw new AppError(body?.error || '無法建立帳號')
      }
      if (!body.user) throw new AppError('建立帳號成功但無法讀取資料')
      if (candidate && (body.user.organization_id !== actor.organizationId || body.user.role !== 'employee' ||
        body.user.access_template !== 'member' || body.user.must_change_password !== true ||
        typeof body.temporaryPassword !== 'string' || !/^[0-9a-f]{64}aA1!$/.test(body.temporaryPassword))) {
        throw new AppError('無法確認開通結果，請查核本團隊名冊，勿重複建立')
      }
      return {
        user: mapUser(body.user),
        message: candidate ? `${body.message || '已建立帳號'} 臨時密碼：${body.temporaryPassword}（僅顯示此次，請安全交付本人）` : body.message || '已建立帳號',
      }
    }
    return candidate ? runOnlineOperation(execute) : execute(() => {})
  },

  async updateProfile(
    actor: AppUser,
    targetUserId: string,
    input: {
      name?: string | null
      nickname?: string | null
      birthDate?: string | null
      jobTitle?: string | null
      hiredAt?: string | null
      notes?: string | null
      accountStatus?: string | null
    },
  ): Promise<AppUser> {
    const tid = requireUuid(targetUserId, '使用者')
    const self = actor.id === tid
    if (!self && !isBossLike(actor)) {
      throw new AppError('僅本人或管理員可更新資料')
    }
    if (input.accountStatus != null && isCanonicalWorkspaceCandidate()) {
      if (actor.role !== 'boss' || self) throw new AppError('僅團隊老闆可調整其他成員的狀態')
      if (Object.keys(input).some(key => key !== 'accountStatus')) throw new AppError('請分開儲存個人資料與成員狀態')
      return runOnlineOperation(async check => {
        const { data, error } = await sb().rpc('candidate_set_member_status', {
          p_target: tid, p_status: assertAccountStatus(input.accountStatus),
        })
        check()
        if (error || !data || data.id !== tid || data.organization_id !== actor.organizationId ||
          data.account_status !== input.accountStatus) throw new AppError('無法確認本團隊成員狀態，請重新讀取')
        return mapUser(data)
      })
    }
    const fields = normalizeProfileFields(input)
    const payload: Record<string, unknown> = {
      nickname: fields.nickname,
      birth_date: fields.birthDate,
      job_title: fields.jobTitle,
      profile_notes: fields.notes,
    }
    if (input.name != null) {
      payload.name = normalizeProfileName(input.name)
    }
    // 到職日：成員僅能首次填寫；之後僅管理員可改
    if (input.hiredAt !== undefined) {
      let existingHired: string | null = null
      if (tid === actor.id) {
        existingHired = actor.hiredAt ?? null
      } else {
        const { data: hiredRow } = await sb()
          .from('profiles')
          .select('hired_at')
          .eq('id', tid)
          .maybeSingle()
        existingHired = (hiredRow?.hired_at as string | null) ?? null
      }
      const nextHired = fields.hiredAt
      if (existingHired && !isBossLike(actor)) {
        if (nextHired !== existingHired) {
          throw new AppError('到職日已鎖定，僅管理員可修改')
        }
      } else {
        payload.hired_at = nextHired
      }
    }
    if (input.accountStatus != null) {
      if (!isBossLike(actor)) throw new AppError('僅管理員可停用帳號')
      payload.account_status = assertAccountStatus(input.accountStatus)
    }
    const updated = await sb()
      .from('profiles')
      .update(payload)
      .eq('id', tid)
      .select(PROFILE_SELECT)
      .single()
    let row = updated.data
    let updError = updated.error
    if (updError && (updError.code === '42703' || updError.code === 'PGRST204') &&
      /\b(role_group_name|role_group_id|access_template|features|permission_overrides)\b/.test(updError.message)) {
      const fallback = await sb()
        .from('profiles')
        .update(payload)
        .eq('id', tid)
        .select(PROFILE_SELECT_CORE)
        .single()
      row = fallback.data as typeof row
      updError = fallback.error
    }
    if (updError || !row) {
      throw new AppError(toUserMessage(updError, '無法更新個人資料'))
    }
    const mapped = mapUser(row)
    return mapped
  },

  async listOrgProfiles(actor: AppUser): Promise<AppUser[]> {
    if (!isBossLike(actor)) assertFeature(actor, 'account')
    const full = await sb()
      .from('profiles')
      .select(PROFILE_SELECT)
      .eq('organization_id', actor.organizationId)
      .order('name')
    if (
      full.error &&
      /role_group_name|access_template|column/i.test(full.error.message)
    ) {
      const fallback = await sb()
        .from('profiles')
        .select(PROFILE_SELECT_CORE)
        .eq('organization_id', actor.organizationId)
        .order('name')
      if (fallback.error) {
        throw new AppError(toUserMessage(fallback.error, '無法載入名冊'))
      }
      return (fallback.data ?? [])
        .map((row) => mapUser(row))
        .filter((m) => !isPurgedDirectoryMember(m))
    }
    if (full.error) throw new AppError(toUserMessage(full.error, '無法載入名冊'))
    return (full.data ?? [])
      .map((row) => mapUser(row))
      .filter((m) => !isPurgedDirectoryMember(m))
  },

  async deleteMemberAccount(
    actor: AppUser,
    input: { targetUserId: string; confirmName: string },
  ): Promise<{ message: string; mode: string }> {
    if (isCanonicalWorkspaceCandidate()) throw new AppError('請停用本團隊成員，無法刪除共用登入帳號')
    assertFeature(actor, 'account')
    const confirmName = input.confirmName.trim()
    if (!confirmName) throw new AppError('請填寫被刪除者姓名以確認')
    const { data, error } = await sb().functions.invoke('admin-delete-member', {
      body: {
        targetUserId: input.targetUserId,
        confirmName,
      },
    })
    const body = data as {
      error?: string
      message?: string
      mode?: string
    } | null
    if (error) {
      const ctx = (error as { context?: Response }).context
      if (ctx && typeof ctx.json === 'function') {
        try {
          const errBody = (await ctx.json()) as { error?: string }
          if (errBody?.error) throw new AppError(errBody.error)
        } catch (e) {
          if (e instanceof AppError) throw e
        }
      }
      if (body?.error) throw new AppError(body.error)
      throw new AppError(toUserMessage(error, '無法刪除帳號'))
    }
    if (!body || body.error) {
      throw new AppError(body?.error || '無法刪除帳號')
    }
    return {
      message: body.message || '已刪除帳號',
      mode: body.mode || 'unknown',
    }
  },

  async listRoleGroups(actor: AppUser) {
    const { data, error } = await sb()
      .from('org_role_groups')
      .select('id, name, template, finance_authorized, permissions')
      .eq('organization_id', actor.organizationId)
      .order('name')
    if (error) {
      return []
    }
    return (data ?? []).map((row) =>
      withNormalizedFeatures({
        id: String(row.id),
        name: String(row.name),
        template: row.template as 'owner' | 'admin' | 'member' | 'finance',
        financeAuthorized: Boolean(row.finance_authorized),
        features: (row.permissions as Record<string, boolean> | null) ?? null,
      }),
    )
  },

  async createRoleGroup(
    actor: AppUser,
    input: {
      name: string
      template: 'owner' | 'admin' | 'member' | 'finance'
      financeAuthorized: boolean
      features?: import('@/domain/featureAccess').FeatureMap
    },
  ) {
    if (!isBossLike(actor)) throw new AppError('僅管理員可管理身分及權限')
    if (input.template === 'finance') throw new AppError('財務身分已停用')
    const name = input.name.trim()
    if (!name) throw new AppError('請輸入身分組名稱')
    const features =
      input.features ?? templateToAccessFields(input.template).features
    const { data, error } = await sb()
      .from('org_role_groups')
      .insert({
        organization_id: actor.organizationId,
        name,
        template: input.template,
        finance_authorized: input.template === 'owner',
        permissions: features,
        created_by: actor.id,
      })
      .select('id, name, template, finance_authorized, permissions')
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法建立身分組'))
    return withNormalizedFeatures({
      id: String(data.id),
      name: String(data.name),
      template: data.template as 'owner' | 'admin' | 'member' | 'finance',
      financeAuthorized: Boolean(data.finance_authorized),
      features: (data.permissions as Record<string, boolean> | null) ?? features,
    })
  },

  async updateRoleGroupFeatures(
    actor: AppUser,
    groupId: string,
    features: import('@/domain/featureAccess').FeatureMap,
  ) {
    if (!isBossLike(actor)) throw new AppError('僅管理員可管理身分及權限')
    const { data, error } = await sb()
      .from('org_role_groups')
      .update({ permissions: features })
      .eq('id', requireUuid(groupId, '身分組'))
      .eq('organization_id', actor.organizationId)
      .select('id, name, template, finance_authorized, permissions')
      .single()
    if (error) throw new AppError(toUserMessage(error, '無法更新身分組權限'))
    return withNormalizedFeatures({
      id: String(data.id),
      name: String(data.name),
      template: data.template as 'owner' | 'admin' | 'member' | 'finance',
      financeAuthorized: Boolean(data.finance_authorized),
      features: (data.permissions as Record<string, boolean> | null) ?? features,
    })
  },

  async setMemberAccess(
    actor: AppUser,
    targetUserId: string,
    input: {
      roleGroupId?: string | null
      roleGroupName: string
      accessTemplate: 'owner' | 'admin' | 'member'
      financeAuthorized: boolean
      features?: import('@/domain/featureAccess').FeatureMap | null
      permissionOverrides?: Partial<
        import('@/domain/featureAccess').FeatureMap
      > | null
    },
  ): Promise<AppUser> {
    if (!isBossLike(actor)) throw new AppError('僅管理員可管理身分及權限')
    if (input.accessTemplate === 'owner' && !isBossLike(actor)) {
      throw new AppError('僅管理員可授予管理員等級權限')
    }
    const tid = requireUuid(targetUserId, '使用者')
    const { data, error } = await sb().rpc('boss_set_member_access', {
      p_target_user_id: tid,
      p_role_group_name: input.roleGroupName,
      p_access_template: input.accessTemplate,
      p_finance_authorized: input.accessTemplate === 'owner',
      p_role_group_id: input.roleGroupId ?? null,
      p_features: input.features ?? null,
      p_permission_overrides: input.permissionOverrides ?? null,
    })
    if (error) {
      const msg = error.message || ''
      if (/boss_set_member_access|schema cache|Could not find the function/i.test(msg)) {
        throw new AppError(
          '後端尚未安裝權限設定函式。請在 Supabase 執行 migration：20261111_boss_set_member_access_apply.sql 後再試。',
        )
      }
      if (/privileged profile fields/i.test(msg)) {
        throw new AppError(
          '權限欄位受保護，無法直接修改。請確認已套用最新資料庫更新後再試。',
        )
      }
      throw new AppError(toUserMessage(error, '無法設定權限'))
    }
    if (!data) throw new AppError('無法設定權限')
    const mapped = mapUser(data as Parameters<typeof mapUser>[0])
    return mapped
  },

  /** Active org members for pickers (todos, assignees). Excludes disabled / soft-deleted. */
  async listActiveOrgMembers(actor: AppUser): Promise<AppUser[]> {
    const { data, error } = await sb()
      .from('profiles')
      .select(PROFILE_SELECT_CORE)
      .eq('organization_id', actor.organizationId)
      .neq('account_status', 'disabled')
      .order('name')
    if (error) {
      // Fallback without account_status filter if column missing.
      if (/account_status|column/i.test(error.message)) {
        const fallback = await sb()
          .from('profiles')
          .select(
            'id, organization_id, name, role, email, login_id, phone, pay_type, line_user_id, finance_authorized, nickname, birth_date, job_title, hired_at, profile_notes, created_at',
          )
          .eq('organization_id', actor.organizationId)
          .order('name')
        if (fallback.error) {
          throw new AppError(toUserMessage(fallback.error, '無法載入成員'))
        }
        return (fallback.data ?? []).map((row) => mapUser(row))
      }
      throw new AppError(toUserMessage(error, '無法載入成員'))
    }
    return (data ?? [])
      .map((row) => mapUser(row))
      .filter(
        (m) => m.accountStatus !== 'disabled' && !isPurgedDirectoryMember(m),
      )
  },
}
