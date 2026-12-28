/** Presentation model; does not grant permissions or create memberships. */
export interface WorkspaceTeamOption {
  id: string
  name: string
  role: '團隊老闆' | '管理員' | '師傅'
  owned: boolean
}
export function workspaceMark(name: string): string {
  const label = name.trim()
  if (label.startsWith('偉豐')) return 'WF'
  if (label.startsWith('宏誠')) return 'HC'
  return Array.from(label).slice(0, 2).join('').toUpperCase() || '工'
}

export interface OwnWorkspaceMembership {
  id: string
  name: string | null
  role: '團隊老闆' | '管理員' | '師傅'
  owned: boolean
  switchable?: boolean
  membershipId?: string
}
/** Interpret only authenticated user's membership rows. Membership records
 * are read-only information; never use them to grant active team privileges.
 */
export function parseOwnMemberships(rows: unknown, userId: string): OwnWorkspaceMembership[] {
  if (!Array.isArray(rows)) throw new Error('無法確認團隊成員資格')
  const teams: OwnWorkspaceMembership[] = []
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object' || raw.user_id !== userId || typeof raw.organization_id !== 'string') throw new Error('團隊成員資格資料異常')
    const owned = raw.relationship === 'owner'
    if (owned ? raw.role !== 'owner' : raw.relationship !== 'member' || !['admin','member'].includes(raw.role)) throw new Error('無法確認團隊身分')
    if (teams.some(team=>team.id===raw.organization_id || team.owned===owned)) throw new Error('團隊成員資格超過限制')
    // Organizations RLS may withhold names of non-active teams. Never invent a name.
    const related = Array.isArray(raw.organizations) ? raw.organizations[0] : raw.organizations
    teams.push({ id:raw.organization_id, name:typeof related?.name==='string' && related.name.trim() ? related.name.trim() : null, role:owned?'團隊老闆':raw.role==='admin'?'管理員':'師傅', owned, ...(typeof raw.switchable==='boolean'?{switchable:raw.switchable}:{}), ...(typeof raw.membership_id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw.membership_id)?{membershipId:raw.membership_id}:{}) })
  }
  return teams
}
