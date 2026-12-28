import { LINE_BRAND, lineTheme, textMsg } from './messages.ts'
import type { LineMessage, Profile, Sb } from './types.ts'
import { appBaseUrl } from './navigation.ts'

export async function buildTodosMessages(admin: Sb, profile: Profile): Promise<LineMessage[]> {
  const { data, error } = await admin
    .from('notices')
    .select('id, title, detail, status, href, created_at')
    .eq('user_id', profile.id)
    .eq('organization_id', profile.organization_id)
    .eq('kind', 'todo')
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(10)

  if (error) {
    console.warn('[line-webhook] todos query failed', error.message)
    return [textMsg('讀取待辦失敗，請稍後再試。')]
  }

  const todos = data ?? []
  if (todos.length === 0) return [textMsg('目前沒有待辦事項')]

  const appBase = appBaseUrl()
  const bubbles = todos.map((t) => todoBubble(t, appBase, profile))
  return [
    {
      type: 'flex',
      altText: `待辦事項 ${todos.length} 筆`,
      contents: {
        type: 'carousel',
        contents: bubbles,
      },
    },
  ]
}

function todoViewUri(
  href: string | null | undefined,
  appBase: string,
): string {
  const raw = (href || '/todos').trim()
  if (/^https?:\/\//i.test(raw)) return raw
  const path = raw.startsWith('/') ? raw : `/${raw}`
  return `${appBase}${path}`
}

function todoBubble(
  t: {
    id: string
    title: string
    detail: string | null
    href: string | null
    created_at: string
  },
  appBase: string,
  profile?: Profile,
): Record<string, unknown> {
  const detail = (t.detail || '').slice(0, 120) || '（無說明）'
  const theme = lineTheme(profile)
  return {
    type: 'bubble',
    styles: {
      body: { backgroundColor: theme.surface },
      footer: { backgroundColor: theme.background },
    },
    body: {
      type: 'box',
      layout: 'vertical',
      contents: [
        { type: 'text', text: '待辦', size: 'xs', color: theme.accent },
        {
          type: 'text',
          text: String(t.title).slice(0, 40),
          weight: 'bold',
          size: 'md',
          wrap: true,
          color: LINE_BRAND.text,
        },
        {
          type: 'text',
          text: detail,
          size: 'sm',
          wrap: true,
          color: LINE_BRAND.mutedText,
        },
      ],
      spacing: 'sm',
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: theme.primaryAction,
          action: {
            type: 'postback',
            label: '標記完成',
            data: `a=todo_done&id=${t.id}`,
            displayText: '標記完成',
          },
        },
        {
          type: 'button',
          style: 'secondary',
          action: {
            type: 'uri',
            label: '查看',
            uri: todoViewUri(t.href, appBase),
          },
        },
      ],
    },
  }
}

export async function completeTodo(
  admin: Sb,
  profile: Profile,
  todoId: string,
): Promise<LineMessage[]> {
  if (!todoId) return [textMsg('待辦編號無效。')]
  const { data, error } = await admin.rpc('complete_line_todo_atomic', {
    p_id: todoId, p_org: profile.organization_id, p_profile: profile.id, p_line_user_id: profile.line_user_id,
  })
  if (error) {
    console.warn('[line-webhook] complete todo failed', error.message)
    return [textMsg('標記完成失敗，請稍後再試。')]
  }
  if (!data) return [textMsg('找不到此待辦，或無權限操作。')]
  return [textMsg(`已完成：${data.title}\n網站待辦中心會同步更新。`)]
}

export async function viewTodo(
  admin: Sb,
  profile: Profile,
  todoId: string,
): Promise<LineMessage[]> {
  const { data, error } = await admin
    .from('notices')
    .select('id, title, detail, href, status, created_at')
    .eq('id', todoId)
    .eq('user_id', profile.id)
    .eq('organization_id', profile.organization_id)
    .maybeSingle()
  if (error || !data) return [textMsg('找不到此待辦。')]
  const href = data.href ? `\n連結：請到工程管家開啟 ${data.href}` : ''
  return [
    textMsg(
      `【${data.title}】\n${data.detail || '（無說明）'}\n狀態：${data.status}${href}`,
    ),
  ]
}
