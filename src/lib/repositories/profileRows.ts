import type { AppUser, UserRole } from '@/domain/types'
import { sb } from './client'

export const PROFILE_SELECT_CORE =
  'id, organization_id, name, role, email, login_id, phone, pay_type, line_user_id, finance_authorized, nickname, birth_date, job_title, hired_at, account_status, profile_notes, must_change_password, created_at'

/** Includes role-group columns when migration is applied; falls back to core. */
export const PROFILE_SELECT = `${PROFILE_SELECT_CORE}, role_group_name, role_group_id, access_template, features, permission_overrides`

/** Soft-purged shells: keep for history FKs but never show in live member UIs. */
export function isPurgedDirectoryMember(m: AppUser): boolean {
  if ((m.name ?? '').includes('（已刪除）')) return true
  return false
}

export async function selectProfileRow(userId: string, strict = false) {
  const client = sb()
  const full = await client
    .from('profiles')
    .select(PROFILE_SELECT)
    .eq('id', userId)
    .maybeSingle()
  if (strict) return full
  if (
    full.error &&
    /role_group_name|access_template|login_id|must_change_password|column/i.test(
      full.error.message,
    )
  ) {
    const core = await client
      .from('profiles')
      .select(PROFILE_SELECT_CORE)
      .eq('id', userId)
      .maybeSingle()
    if (
      core.error &&
      /login_id|must_change_password|column/i.test(core.error.message)
    ) {
      const withoutMust = await client
        .from('profiles')
        .select(
          'id, organization_id, name, role, email, login_id, phone, pay_type, line_user_id, finance_authorized, nickname, birth_date, job_title, hired_at, account_status, profile_notes, created_at',
        )
        .eq('id', userId)
        .maybeSingle()
      if (
        withoutMust.error &&
        /login_id|column/i.test(withoutMust.error.message)
      ) {
        return client
          .from('profiles')
          .select(
            'id, organization_id, name, role, email, phone, pay_type, line_user_id, finance_authorized, nickname, birth_date, job_title, hired_at, account_status, profile_notes, created_at',
          )
          .eq('id', userId)
          .maybeSingle()
      }
      return withoutMust
    }
    return core
  }
  return full
}

export function mapUser(row: {
  id: string
  organization_id: string
  name: string
  role: string
  email: string | null
  login_id?: string | null
  must_change_password?: boolean | null
  phone: string | null
  pay_type: AppUser['payType'] | null
  line_user_id: string | null
  finance_authorized: boolean | null
  nickname?: string | null
  birth_date?: string | null
  job_title?: string | null
  hired_at?: string | null
  account_status?: string | null
  profile_notes?: string | null
  role_group_name?: string | null
  role_group_id?: string | null
  access_template?: string | null
  features?: Record<string, boolean> | null
  permission_overrides?: Record<string, boolean> | null
  created_at: string
}): AppUser {
  const accessTemplate =
    row.access_template === 'owner' ||
    row.access_template === 'admin' ||
    row.access_template === 'member'
      ? row.access_template
      : null
  return {
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    role: row.role as UserRole,
    email: row.email ?? undefined,
    loginId: row.login_id ?? null,
    mustChangePassword: Boolean(row.must_change_password),
    phone: row.phone ?? undefined,
    payType: row.pay_type ?? undefined,
    lineUserId: row.line_user_id,
    financeAuthorized: Boolean(row.finance_authorized),
    nickname: row.nickname ?? null,
    birthDate: row.birth_date ?? null,
    jobTitle: row.job_title ?? null,
    hiredAt: row.hired_at ?? null,
    accountStatus:
      row.account_status === 'disabled' ? 'disabled' : 'active',
    notes: row.profile_notes ?? null,
    roleGroupName: row.role_group_name ?? null,
    roleGroupId: row.role_group_id ?? null,
    accessTemplate,
    features: row.features ?? null,
    permissionOverrides: row.permission_overrides ?? null,
    createdAt: row.created_at,
  }
}
