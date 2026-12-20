import { requireUuid } from '@/lib/ids'
import type { AppNotice, AppUser } from '@/domain/types'
import { AppError, toUserMessage } from '@/lib/errors'
import { taipeiDateString } from '@/lib/time'
import { sb } from './client'

export const notificationsRepos = {
  /** Create in-app notices for sites with warranty ending within daysAhead. */
  async ensureWarrantyNotices(actor: AppUser, daysAhead = 30, assertConnected?: () => void): Promise<number> {
    assertConnected?.()
    const today = taipeiDateString()
    const until = new Date()
    until.setDate(until.getDate() + daysAhead)
    const untilStr = taipeiDateString(until)

    const { data: sites, error } = await sb()
      .from('sites')
      .select('id, name, warranty_until')
      .not('warranty_until', 'is', null)
      .gte('warranty_until', today)
      .lte('warranty_until', untilStr)
    if (error) throw new AppError(toUserMessage(error, '無法檢查保固'))

    let created = 0
    for (const site of sites ?? []) {
      assertConnected?.()
      const title = `保固即將到期：${site.name}`
      const { data: existing, error: existingError } = await sb()
        .from('notices')
        .select('id')
        .eq('user_id', actor.id)
        .eq('title', title)
        .eq('status', 'open')
        .limit(1)
      assertConnected?.()
      if (existingError) throw new AppError(toUserMessage(existingError, '無法確認保固通知'))
      if (existing && existing.length > 0) continue

      const { error: noticeError } = await sb().rpc('create_org_notices', {
        p_recipient_ids: [actor.id],
        p_kind: 'todo',
        p_title: title,
        p_detail: `保固日 ${site.warranty_until}（${daysAhead} 天內）。請確認是否需安排回訪。`,
        p_href: `/sites/${site.id}`,
        p_as_todo: true,
      })
      if (noticeError) throw new AppError(toUserMessage(noticeError, '無法建立保固通知'))
      created += 1
    }
    return created
  },

  async listNotices(userId: string): Promise<AppNotice[]> {
    const uid = requireUuid(userId, '使用者')
    const { data, error } = await sb()
      .from('notices')
      .select(
        'id, organization_id, user_id, kind, title, detail, status, unread, href, created_at',
      )
      .eq('user_id', uid)
      .order('created_at', { ascending: false })
    if (error) throw new AppError(toUserMessage(error, '無法載入通知'))
    return (data ?? []).map((row) => ({
      id: String(row.id),
      organizationId: String(row.organization_id),
      userId: String(row.user_id),
      kind: row.kind as AppNotice['kind'],
      title: String(row.title),
      detail: String(row.detail),
      status: row.status as AppNotice['status'],
      unread: Boolean(row.unread),
      createdAt: String(row.created_at),
      href: (row.href as string | undefined) ?? undefined,
    }))
  },

  async markNoticeRead(id: string): Promise<void> {
    const nid = requireUuid(id, '通知')
    const { data, error } = await sb()
      .from('notices')
      .update({ unread: false })
      .eq('id', nid)
      .select('id')
      .single()
    if (error || !data) throw new AppError(toUserMessage(error, '無法標記已讀'))
  },

  async completeNotice(id: string): Promise<void> {
    const nid = requireUuid(id, '通知')
    const { data, error } = await sb()
      .from('notices')
      .update({ unread: false, status: 'done' })
      .eq('id', nid)
      .select('id')
      .single()
    if (error || !data) throw new AppError(toUserMessage(error, '無法完成待辦'))
  },

  async deleteNotice(userId: string, id: string): Promise<void> {
    const uid = requireUuid(userId, '使用者')
    const nid = requireUuid(id, '通知')
    const { data, error } = await sb()
      .from('notices')
      .delete()
      .eq('id', nid)
      .eq('user_id', uid)
      .select('id')
      .single()
    if (error || !data) throw new AppError(toUserMessage(error, '無法刪除通知'))
  },

  async clearReadNotices(userId: string): Promise<number> {
    const uid = requireUuid(userId, '使用者')
    const { data, error } = await sb()
      .from('notices')
      .delete()
      .eq('user_id', uid)
      .eq('unread', false)
      .select('id')
    if (error) throw new AppError(toUserMessage(error, '無法清除已讀通知'))
    return (data ?? []).length
  },
}
