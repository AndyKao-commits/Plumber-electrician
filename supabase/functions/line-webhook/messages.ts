import type { LineMessage, Profile } from './types.ts'

// Keep LINE Flex cards in step with the website's shared light design tokens.
export const LINE_BRAND = {
  background: '#EEF3F4',
  surface: '#FFFFFF',
  accent: '#1F7A74',
  primaryAction: '#1B3A4B',
  text: '#17303D',
  mutedText: '#4A6572',
} as const

export function lineTheme(_profile?: Profile) {
  return LINE_BRAND
}

export function textMsg(text: string): LineMessage {
  return { type: 'text', text: text.slice(0, 4000) }
}

type FlexButton = {
  label: string
  data?: string
  uri?: string
  style?: 'primary' | 'secondary'
}

/** Single-card Flex menu (same visual language as 待辦). */
export function flexMenu(input: {
  altText: string
  eyebrow: string
  title: string
  body: string
  buttons?: FlexButton[]
  profile?: Profile
}): LineMessage {
  return {
    type: 'flex',
    altText: input.altText.slice(0, 400),
    contents: actionBubble(input),
  }
}

export function actionBubble(input: {
  eyebrow: string
  title: string
  body: string
  buttons?: FlexButton[]
  profile?: Profile
}): Record<string, unknown> {
  const theme = lineTheme(input.profile)
  const buttons = (input.buttons ?? []).slice(0, 4).map((b, i) => {
    const style = b.style ?? (i === 0 ? 'primary' : 'secondary')
    const action = b.uri
      ? { type: 'uri', label: b.label.slice(0, 20), uri: b.uri }
      : {
          type: 'postback',
          label: b.label.slice(0, 20),
          data: String(b.data ?? '').slice(0, 300),
          displayText: b.label.slice(0, 20),
        }
    return {
      type: 'button',
      style,
      color: style === 'primary' ? theme.primaryAction : undefined,
      action,
    }
  })

  const bubble: Record<string, unknown> = {
    type: 'bubble',
    styles: {
      body: { backgroundColor: theme.surface },
      footer: { backgroundColor: theme.background },
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        {
          type: 'text',
          text: input.eyebrow.slice(0, 20) || '操作',
          size: 'xs',
          color: theme.accent,
        },
        {
          type: 'text',
          text: input.title.slice(0, 40),
          weight: 'bold',
          size: 'md',
          wrap: true,
          color: LINE_BRAND.text,
        },
        {
          type: 'text',
          text: input.body.slice(0, 400) || ' ',
          size: 'sm',
          wrap: true,
          color: LINE_BRAND.mutedText,
        },
      ],
    },
  }
  if (buttons.length > 0) {
    bubble.footer = {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: buttons,
    }
  }
  return bubble
}

/** Site picker as Flex carousel (one card per site). */
export function siteCarousel(input: {
  altText: string
  eyebrow: string
  sites: Array<{ id: string; name: string }>
  actionPrefix: string
  extraButtons?: FlexButton[]
  profile?: Profile
}): LineMessage[] {
  if (input.sites.length === 0) {
    return [
      flexMenu({
        altText: input.altText,
        eyebrow: input.eyebrow,
        title: '沒有可用工地',
        body: '請先到工程管家建立工地。',
        profile: input.profile,
        buttons: input.extraButtons?.length
          ? input.extraButtons
          : [{ label: '取消', data: 'a=cancel', style: 'secondary' }],
      }),
    ]
  }

  const bubbles = input.sites.slice(0, 10).map((s) =>
    actionBubble({
      eyebrow: input.eyebrow,
      title: s.name.slice(0, 40),
      body: ' ',
      profile: input.profile,
      buttons: [
        {
          label: '選擇',
          data: `${input.actionPrefix}${s.id}`,
          style: 'primary',
        },
      ],
    }),
  )

  if (input.extraButtons?.length) {
    bubbles.push(
      actionBubble({
        eyebrow: input.eyebrow,
        title: '其他選項',
        body: '不指定工地或取消',
        profile: input.profile,
        buttons: input.extraButtons,
      }),
    )
  }

  return [
    {
      type: 'flex',
      altText: input.altText.slice(0, 400),
      contents: {
        type: 'carousel',
        contents: bubbles.slice(0, 12),
      },
    },
  ]
}
