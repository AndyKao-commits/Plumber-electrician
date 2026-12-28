import type { LineMessage } from './types.ts'
import { flexMenu } from './messages.ts'

export function liffSharedUri(path: 'todos'): string {
  const shared = (Deno.env.get('LIFF_ID') ?? '').trim()
  return shared ? `https://liff.line.me/${shared}/${path}` : `${appBaseUrl()}/liff/${path}`
}

export function withSafePrefill(uri: string, params: Record<string, string | number | undefined>): string {
  const url = new URL(uri)
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && String(value).length <= 200) url.searchParams.set(key, String(value))
  }
  return url.toString()
}

export function appBaseUrl(): string {
  const fromEnv = (Deno.env.get('APP_BASE_URL') ?? '').trim().replace(/\/$/, '')
  return fromEnv || 'https://plumber-electrician-seven.vercel.app'
}

// ----- Location footprints (到點打卡／足跡) -----

/**
 * Prefer dedicated LIFF apps (Endpoint = exact page) to avoid double redirect.
 * Fallbacks: shared LIFF_ID with path, then plain site URL.
 */
export function locationLiffUri(): string {
  const dedicated = (Deno.env.get('LIFF_ID_LOCATION') ?? '').trim()
  if (dedicated) return `https://liff.line.me/${dedicated}`
  const shared = (Deno.env.get('LIFF_ID') ?? '').trim()
  if (shared) return `https://liff.line.me/${shared}/location`
  return `${appBaseUrl()}/liff/location`
}

export function attendanceLiffUri(): string {
  const dedicated = (Deno.env.get('LIFF_ID_ATTENDANCE') ?? '').trim()
  if (dedicated) return `https://liff.line.me/${dedicated}`
  const shared = (Deno.env.get('LIFF_ID') ?? '').trim()
  if (shared) return `https://liff.line.me/${shared}/attendance`
  return `${appBaseUrl()}/liff/attendance`
}

export function expenseLiffUri(): string {
  const dedicated = (Deno.env.get('LIFF_ID_EXPENSE') ?? '').trim()
  if (dedicated) return `https://liff.line.me/${dedicated}`
  const shared = (Deno.env.get('LIFF_ID') ?? '').trim()
  if (shared) return `https://liff.line.me/${shared}/expense`
  return `${appBaseUrl()}/liff/expense`
}

export function promptNativePhotoUpload(): LineMessage[] {
  return [flexMenu({
    altText: '上傳施工照片',
    eyebrow: '施工照片',
    title: '上傳照片',
    body: '選擇工地及照片類型後，直接在 LINE 聊天室傳送照片。',
    buttons: [{ label: '開始上傳', data: 'a=photo_start', style: 'primary' }],
  })]
}

export function handoffAttendanceToLiff(): LineMessage[] {
  return [
    flexMenu({
      altText: '出勤打卡',
      eyebrow: '出勤',
      title: '出勤打卡',
      body: '開啟後即可一鍵上下班。',
      buttons: [
        { label: '開啟出勤', uri: attendanceLiffUri(), style: 'primary' },
      ],
    }),
  ]
}

/** Prefer LIFF GPS page — opens and starts locating immediately. */
export function handoffLocationToLiff(): LineMessage[] {
  return [
    flexMenu({
      altText: '紀錄地點',
      eyebrow: '地點',
      title: '紀錄地點',
      body: '開啟後會自動定位。',
      buttons: [
        { label: '開啟定位', uri: locationLiffUri(), style: 'primary' },
      ],
    }),
  ]
}

/** One-page expense/receipt form instead of multi-step chat. */
export function handoffExpenseToLiff(): LineMessage[] {
  return [
    flexMenu({
      altText: '記帳',
      eyebrow: '記帳',
      title: '記帳',
      body: '一頁填金額送出，不用一步步輸入。',
      buttons: [
        { label: '開啟記帳', uri: expenseLiffUri(), style: 'primary' },
      ],
    }),
  ]
}
