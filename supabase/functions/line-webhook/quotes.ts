import type { LineMessage, Profile, Sb } from './types.ts'
import { actionBubble, flexMenu, textMsg } from './messages.ts'
import { appBaseUrl } from './navigation.ts'
import { isManagerProfile } from './accounts.ts'
import { listSitesForProfile } from './sites.ts'

export async function buildQuotesLineMessages(
  admin: Sb,
  profile: Profile,
): Promise<LineMessage[]> {
  const allowedSites = isManagerProfile(profile) ? null : await listSitesForProfile(admin, profile)
  if (allowedSites && !allowedSites.length) return [textMsg('沒有可查詢的報價案件。')]
  let query = admin.from('quotations')
    .select('id, title, quote_number, customer_name, site_address, amount_after_tax, workflow_status, current_version, updated_at')
    .eq('organization_id', profile.organization_id)
  if (allowedSites) query = query.in('project_id', allowedSites.map(site => site.id))
  const { data, error } = await query.order('updated_at', { ascending: false }).limit(10)
  if (error) {
    console.warn('[line-webhook] quotes query failed', error.message)
    return [textMsg('讀取報價失敗，請稍後再試。')]
  }
  const rows = data ?? []
  if (rows.length === 0) {
    return [
      flexMenu({
        altText: '尚無報價案件',
        eyebrow: '報價管理',
        title: '尚無報價案件',
        body: '請到工程管家建立報價案件後再查看',
        buttons: [
          {
            label: '開啟報價',
            uri: `${appBaseUrl()}/quotes`,
            style: 'primary',
          },
        ],
      }),
    ]
  }

  const appBase = appBaseUrl()
  const bubbles = rows.map((q) => {
    const status = String(q.workflow_status || 'editing')
    const total = Number(q.amount_after_tax || 0)
    return actionBubble({
      eyebrow: '報價案件',
      title: String(q.title || '報價').slice(0, 40),
      body: `${q.quote_number || ''}\n客戶：${q.customer_name || '—'}\n總額：NT$${total.toLocaleString()}\n狀態：${status}${
        q.current_version ? ` · v${q.current_version}` : ''
      }`,
      buttons: [
        {
          label: '查看細項',
          data: `a=quote_view&id=${q.id}`,
          style: 'primary',
        },
        {
          label: '開啟匯出',
          uri: `${appBase}/quotes/${q.id}?export=1`,
          style: 'secondary',
        },
      ],
    })
  })

  return [
    {
      type: 'flex',
      altText: `報價案件 ${rows.length} 筆`,
      contents: {
        type: 'carousel',
        contents: bubbles.slice(0, 10),
      },
    },
  ]
}

export async function viewQuoteOnLine(
  admin: Sb,
  profile: Profile,
  quoteId: string,
): Promise<LineMessage[]> {
  const allowedSites = isManagerProfile(profile) ? null : await listSitesForProfile(admin, profile)
  if (allowedSites && !allowedSites.length) return [textMsg('找不到此報價案件，或沒有權限。')]
  const { data: quote, error } = await admin
    .from('quotations')
    .select(
      'id, project_id, title, quote_number, customer_name, site_address, amount_after_tax, amount_before_tax, discount, tax_amount, workflow_status, current_version',
    )
    .eq('id', quoteId)
    .eq('organization_id', profile.organization_id)
    .maybeSingle()
  if (error || !quote || (allowedSites && !allowedSites.some(site => site.id === quote.project_id))) {
    return [textMsg('找不到此報價案件，或沒有權限。')]
  }
  const { data: items } = await admin
    .from('quotation_items')
    .select('line_no, kind, description, qty, unit, unit_price, amount')
    .eq('quotation_id', quoteId)
    .order('line_no', { ascending: true })
    .limit(20)
  const lines = (items ?? [])
    .map(
      (i) =>
        `${i.line_no}. ${i.description} ${i.qty}${i.unit} NT$${Number(i.amount).toLocaleString()}`,
    )
    .join('\n')
  return [
    flexMenu({
      altText: `報價 ${quote.title}`,
      eyebrow: '報價細項',
      title: String(quote.title).slice(0, 40),
      body: `${quote.quote_number || ''}\n客戶：${quote.customer_name || '—'}\n地址：${
        quote.site_address || '—'
      }\n小計 NT$${Number(quote.amount_before_tax || 0).toLocaleString()} · 折扣 NT$${Number(
        quote.discount || 0,
      ).toLocaleString()} · 稅額 NT$${Number(quote.tax_amount || 0).toLocaleString()}\n總額 NT$${Number(
        quote.amount_after_tax || 0,
      ).toLocaleString()}\n\n${lines || '（無細項）'}`,
      buttons: [
        {
          label: '匯出報價連結',
          uri: `${appBaseUrl()}/quotes/${quote.id}?export=1`,
          style: 'primary',
        },
        {
          label: '開啟案件',
          uri: `${appBaseUrl()}/quotes/${quote.id}`,
          style: 'secondary',
        },
      ],
    }),
  ]
}
