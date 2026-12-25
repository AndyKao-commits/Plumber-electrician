import type { DraftRow, FlowStatus, FlowType, Profile, Sb } from './types.ts'

export async function getActiveDraft(admin: Sb, lineUserId: string): Promise<DraftRow | null> {
  const { data, error } = await admin
    .from('line_flow_drafts')
    .select(
      'id, organization_id, profile_id, line_user_id, flow_type, flow_status, current_step, draft_payload, last_activity_at, paused_at, expires_at',
    )
    .eq('line_user_id', lineUserId)
    .in('flow_status', ['collecting', 'awaiting_confirmation', 'processing', 'paused'])
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) {
    throw new Error('draft lookup failed')
  }
  if (!data) return null
  return {
    ...(data as DraftRow),
    draft_payload: (data.draft_payload as Record<string, unknown>) || {},
  }
}

export async function createDraft(
  admin: Sb,
  profile: Profile,
  flowType: FlowType,
  step: string,
  payload: Record<string, unknown>,
): Promise<DraftRow> {
  const { data, error } = await admin
    .from('line_flow_drafts')
    .insert({
      organization_id: profile.organization_id,
      profile_id: profile.id,
      line_user_id: profile.line_user_id,
      flow_type: flowType,
      flow_status: 'collecting',
      current_step: step,
      draft_payload: payload,
      last_activity_at: new Date().toISOString(),
    })
    .select(
      'id, organization_id, profile_id, line_user_id, flow_type, flow_status, current_step, draft_payload, last_activity_at, paused_at, expires_at',
    )
    .single()
  if (error) {
    console.warn('[line-webhook] create draft failed', error.message)
    throw new Error('無法建立流程草稿')
  }
  return {
    ...(data as DraftRow),
    draft_payload: (data.draft_payload as Record<string, unknown>) || {},
  }
}

export async function touchDraft(
  admin: Sb,
  draftId: string,
  patch: Partial<{
    flow_status: FlowStatus
    current_step: string | null
    draft_payload: Record<string, unknown>
    paused_at: string | null
    expires_at: string | null
  }>,
): Promise<void> {
  const { error } = await admin
    .from('line_flow_drafts')
    .update({
      ...patch,
      last_activity_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', draftId)
  if (error) throw new Error('draft update failed')
}

export async function finalizeDraft(
  admin: Sb,
  draftId: string,
  status: 'completed' | 'cancelled' | 'expired',
): Promise<void> {
  const { error } = await admin
    .from('line_flow_drafts')
    .update({
      flow_status: status,
      current_step: null,
      draft_payload: {},
      paused_at: null,
      expires_at: null,
      last_activity_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', draftId)
  if (error) throw new Error('draft finalization failed')
}
