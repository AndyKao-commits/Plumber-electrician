import type { Profile, Sb } from './types.ts'

export async function listSites(
  admin: Sb,
  organizationId: string,
): Promise<Array<{ id: string; name: string }>> {
  // project_status enum: active | pending_close | closed | warranty (no "archived")
  const { data, error } = await admin
    .from('sites')
    .select('id, name, status')
    .eq('organization_id', organizationId)
    .in('status', ['active', 'pending_close', 'warranty'])
    .order('updated_at', { ascending: false })
    .limit(10)
  if (error) {
    console.warn('[line-webhook] list sites failed', error.message)
    return []
  }
  return (data ?? []).map((s) => ({ id: String(s.id), name: String(s.name) }))
}

export async function listSitesForProfile(
  admin: Sb,
  profile: Profile,
): Promise<Array<{ id: string; name: string }>> {
  const all = await listSites(admin, profile.organization_id)
  if (['boss', 'owner', 'admin'].includes(profile.role || '') || ['owner', 'admin'].includes(profile.access_template || '')) {
    return all
  }
  const { data, error } = await admin
    .from('site_members')
    .select('site_id')
    .eq('user_id', profile.id)
    .eq('organization_id', profile.organization_id)
  if (error) throw new Error('site access lookup failed')
  const allowed = new Set((data ?? []).map((r) => String(r.site_id)))
  if (allowed.size > 0) {
    return all.filter((s) => allowed.has(s.id))
  }
  // No personal rows: if org never assigned anyone, keep open access
  const { count, error: countError } = await admin
    .from('site_members')
    .select('site_id', { count: 'exact', head: true })
    .eq('organization_id', profile.organization_id)
  if (countError || count === null) throw new Error('site access count failed')
  if (count === 0) return all
  return []
}
