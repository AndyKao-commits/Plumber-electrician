import { type AuditAction } from '@/domain/auditLog'
import type { AppUser, AuditLogEntry } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { sb } from './client'

export const auditRepos = {
  async appendAuditLog(
    actor: AppUser,
    input: {
      action: AuditAction | string
      targetType: string
      targetId: string
      before?: unknown
      after?: unknown
      result?: 'ok' | 'error'
      message?: string
    },
  ): Promise<void> {
    // Legacy post-commit audit only. A failed audit must not invite a duplicate business submission.
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        console.warn('[audit] post-commit audit skipped while offline', input.action)
        return
      }
      const { error } = await sb().from('audit_logs').insert({
      action: input.action,
      actor_id: actor.id,
      actor_name: actor.name,
      target_type: input.targetType,
      target_id: input.targetId,
      before_json: input.before == null ? null : JSON.stringify(input.before),
      after_json: input.after == null ? null : JSON.stringify(input.after),
      result: input.result || 'ok',
      message: input.message || null,
      })
      if (error) console.warn('[audit] post-commit audit failed', input.action, error.code)
    } catch {
      console.warn('[audit] post-commit audit failed', input.action)
    }
  },

  async listAuditLogs(): Promise<AuditLogEntry[]> {
    const { data, error } = await sb()
      .from('audit_logs')
      .select(
        'id, organization_id, action, actor_id, actor_name, target_type, target_id, before_json, after_json, result, message, created_at',
      )
      .order('created_at', { ascending: false })
      .limit(80)
    if (error) throw new AppError(toUserMessage(error, '無法載入操作紀錄'))
    return (data ?? []).map((row) => ({
      id: String(row.id),
      organizationId: String(row.organization_id),
      action: String(row.action),
      actorId: String(row.actor_id),
      actorName: String(row.actor_name),
      targetType: String(row.target_type),
      targetId: String(row.target_id),
      beforeJson: (row.before_json as string | null) ?? null,
      afterJson: (row.after_json as string | null) ?? null,
      result: row.result as 'ok' | 'error',
      message: (row.message as string | null) ?? null,
      createdAt: String(row.created_at),
    }))
  },
}
