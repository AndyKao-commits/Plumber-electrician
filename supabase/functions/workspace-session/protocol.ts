const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export type WorkspaceAction =
  | {action:'switch';organizationId:string|null}
  | {action:'join';code:string}
  | {action:'create';name:string}
export function parseWorkspaceAction(raw:unknown):WorkspaceAction|null {
  if (!raw || typeof raw!=='object' || Array.isArray(raw)) return null
  const r=raw as Record<string,unknown>
  // Strict allowlists: caller-supplied user id/email/role are not accepted.
  if (r.action==='switch' && Object.keys(r).every(k=>['action','organizationId'].includes(k)) &&
    (r.organizationId===null || typeof r.organizationId==='string' && uuid.test(r.organizationId))) return {action:'switch',organizationId:r.organizationId}
  if (r.action==='join' && Object.keys(r).every(k=>['action','code'].includes(k)) && typeof r.code==='string' && uuid.test(r.code)) return {action:'join',code:r.code}
  if (r.action==='create' && Object.keys(r).every(k=>['action','name'].includes(k)) && typeof r.name==='string' && r.name.trim().length>=2 && r.name.trim().length<=50) return {action:'create',name:r.name.trim()}
  return null
}
export function isWorkspaceTarget(raw:unknown):raw is {actor_id:string;organization_id:string} {
  if (!raw || typeof raw!=='object') return false
  const row=raw as Record<string,unknown>
  return typeof row.actor_id==='string' && uuid.test(row.actor_id) && typeof row.organization_id==='string' && uuid.test(row.organization_id)
}
