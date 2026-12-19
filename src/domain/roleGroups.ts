import {
  featuresForTemplate,
  normalizeFeatureMap,
  type FeatureMap,
} from '@/domain/featureAccess'
import type { SpecRole } from '@/domain/permissions'
import type { UserRole } from '@/domain/types'

/** Named identity group the 管理員 can assign to teammates. */
export type RoleGroupTemplate = SpecRole | 'finance'

export interface RoleGroupDefinition {
  id: string
  name: string
  /** Maps onto SpecRole; finance = member + financeAuthorized */
  template: RoleGroupTemplate
  financeAuthorized: boolean
  features: FeatureMap
  builtIn?: boolean
}

export const BUILTIN_ROLE_GROUPS: RoleGroupDefinition[] = [
  {
    id: 'grp-owner',
    name: '團隊老闆',
    template: 'owner',
    financeAuthorized: true,
    features: featuresForTemplate('owner'),
    builtIn: true,
  },
  {
    id: 'grp-admin',
    name: '主管',
    template: 'admin',
    financeAuthorized: false,
    features: featuresForTemplate('admin'),
    builtIn: true,
  },
  {
    id: 'grp-member',
    name: '師傅',
    template: 'member',
    financeAuthorized: false,
    features: featuresForTemplate('member'),
    builtIn: true,
  },
]

export const ROLE_GROUP_TEMPLATE_LABELS: Record<RoleGroupTemplate, string> = {
  owner: '團隊老闆（全部權限）',
  admin: '主管（營運核准，不含敏感財務）',
  member: '師傅（現場作業）',
  finance: '舊身分（師傅）',
}

export function templateToAccessFields(template: RoleGroupTemplate): {
  accessTemplate: SpecRole
  financeAuthorized: boolean
  features: FeatureMap
} {
  if (template === 'finance') {
    return {
      accessTemplate: 'member',
      financeAuthorized: false,
      features: featuresForTemplate('member'),
    }
  }
  if (template === 'owner') {
    return {
      accessTemplate: 'owner',
      financeAuthorized: true,
      features: featuresForTemplate('owner'),
    }
  }
  if (template === 'admin') {
    return {
      accessTemplate: 'admin',
      financeAuthorized: false,
      features: featuresForTemplate('admin'),
    }
  }
  return {
    accessTemplate: 'member',
    financeAuthorized: false,
    features: featuresForTemplate('member'),
  }
}

/** Primary administrator account (legacy profiles.role=boss/owner). */
export function isPrimaryBoss(
  user: { role: string } | null | undefined,
): boolean {
  return user?.role === 'boss' || user?.role === 'owner'
}

/**
 * 管理員等級：primary boss/owner，或被指派 accessTemplate=owner 的成員。
 * 底層仍沿用 owner/boss legacy 值以維持資料庫相容。
 */
export function isBossLike(
  user:
    | {
        role: string
        accessTemplate?: string | null
      }
    | null
    | undefined,
): boolean {
  if (!user) return false
  if (isPrimaryBoss(user)) return true
  return user.accessTemplate === 'owner'
}

/** Role passed into hasPermission / assertPermission. */
export function roleLevelNameOf(
  user:
    | {
        role: string
        accessTemplate?: string | null
      }
    | null
    | undefined,
): '團隊老闆' | '管理員' | '師傅' {
  if (!user) return '師傅'
  if (isPrimaryBoss(user)) return '團隊老闆'
  if (user.accessTemplate === 'owner' || user.accessTemplate === 'admin' || user.role === 'admin') return '管理員'
  return '師傅'
}

export function permissionRoleOf(user: {
  role: string
  accessTemplate?: string | null
}): UserRole | SpecRole {
  if (isPrimaryBoss(user) || user.accessTemplate === 'owner') return 'boss'
  if (user.accessTemplate === 'admin' || user.role === 'admin') return 'admin'
  if (user.accessTemplate === 'member' || user.role === 'member') return 'member'
  return 'employee'
}

export function withNormalizedFeatures(
  group: Omit<RoleGroupDefinition, 'features'> & {
    features?: Partial<FeatureMap> | null
  },
): RoleGroupDefinition {
  const defaults = templateToAccessFields(group.template).features
  return {
    ...group,
    features: normalizeFeatureMap(group.features, defaults),
  }
}
