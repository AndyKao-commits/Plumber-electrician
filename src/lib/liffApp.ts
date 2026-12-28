/** LIFF helpers — prefer one LIFF app per page (no path hop / double redirect). */

import liff from '@line/liff'
import {liffEntryForPath,liffApplicationSearch,unresolvedLiffRedirect,type LiffEntry} from './liffEntry'
export type {LiffEntry} from './liffEntry'

const LIFF_ID = (import.meta.env.VITE_LIFF_ID as string | undefined)?.trim() || ''
const LIFF_ID_ATTENDANCE =
  (import.meta.env.VITE_LIFF_ID_ATTENDANCE as string | undefined)?.trim() || ''
const LIFF_ID_LOCATION =
  (import.meta.env.VITE_LIFF_ID_LOCATION as string | undefined)?.trim() || ''
const LIFF_ID_EXPENSE =
  (import.meta.env.VITE_LIFF_ID_EXPENSE as string | undefined)?.trim() || ''

export const LIFF_PATHS = {
  hub: '/liff',
  attendance: '/liff/attendance',
  location: '/liff/location',
  expense: '/liff/expense',
} as const

const initById = new Map<string, Promise<boolean>>()

export function getLiffIdFor(entry: LiffEntry = 'hub'): string | null {
  if (entry === 'attendance') return LIFF_ID_ATTENDANCE || LIFF_ID || null
  if (entry === 'location') return LIFF_ID_LOCATION || LIFF_ID || null
  if (entry === 'expense') return LIFF_ID_EXPENSE || LIFF_ID || null
  // Dedicated apps have different endpoint paths; cannot initialize them
  // on the shared hub.
  return LIFF_ID || null
}

export function isLiffConfigured(entry?: LiffEntry): boolean {
  return Boolean(entry ? getLiffIdFor(entry) : getLiffIdFor('hub'))
}

export function getLiffId(): string | null {
  return getLiffIdFor('hub')
}

/** Detect LINE in-app browser (works even before LIFF SDK init). */
export function isLikelyLineWebView(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Line\//i.test(navigator.userAgent)
}

/**
 * Init LIFF once per id. Returns true when running inside that LIFF context.
 */
export async function ensureLiffReady(
  entry: LiffEntry = 'hub',
): Promise<boolean> {
  const id = getLiffIdFor(entry)
  if (!id) return false
  let pending = initById.get(id)
  if (!pending) {
    pending = (async () => {
      try {
        await liff.init({ liffId: id })
        return true
      } catch {
        // SDK failures can include redirect URL credentials; never log them.
        return false
      }
    })()
    initById.set(id, pending)
  }
  return pending
}

let initializedEntryDocument=false
let authenticatedLiffDocument=false

export function isAuthenticatedLiffDocument(): boolean {
 return authenticatedLiffDocument
}

/** Run before the router or Supabase client loads, on both LINE redirects. */
export async function bootstrapLiffEntry():Promise<boolean>{
 const entry=liffEntryForPath(window.location.pathname)
 if(!entry)return true
 const pending=unresolvedLiffRedirect(window.location.search,window.location.hash)
 if(!isLiffConfigured(entry))return !pending
 if(!await ensureLiffReady(entry))return false
 // The LINE SDK owns the primary redirect. If it has not resolved the
 // credential/state parameters, do not render, persist them, or rewrite URL.
 if(unresolvedLiffRedirect(window.location.search,window.location.hash))return false
 initializedEntryDocument=true
 authenticatedLiffDocument=liff.isInClient?.()===true && liff.isLoggedIn?.()===true
 return true
}
export function currentLiffApplicationSearch(search:string):string{
 return liffApplicationSearch(search,initializedEntryDocument)
}

/** Close LIFF and return to LINE chat. No-op outside LIFF. */
export async function closeLiffWindow(
  entry: LiffEntry = 'hub',
): Promise<{ ok: boolean; reason?: string }> {
  const ready = await ensureLiffReady(entry)
  if (!ready) {
    return {
      ok: false,
      reason: isLikelyLineWebView()
        ? '尚未用對應的 liff.line.me 連結開啟'
        : '請在 LINE 內開啟此頁再關閉',
    }
  }
  try {
    if (typeof liff.closeWindow === 'function') {
      liff.closeWindow()
      return { ok: true }
    }
  } catch (err) {
    console.warn('[liff] closeWindow failed', err)
  }
  return { ok: false, reason: '目前環境無法關閉，請用 LINE 左上角返回' }
}

/**
 * Prefer dedicated LIFF id → `https://liff.line.me/{id}` (Endpoint = exact page).
 * Fallback shared id with path, then plain site URL.
 */
export function liffOpenUrl(entry: LiffEntry, appBase: string): string {
  const base = appBase.replace(/\/$/, '')
  const path = LIFF_PATHS[entry]
  const dedicated =
    entry === 'attendance'
      ? LIFF_ID_ATTENDANCE
      : entry === 'location'
        ? LIFF_ID_LOCATION
        : entry === 'expense'
          ? LIFF_ID_EXPENSE
          : ''
  if (dedicated) return `https://liff.line.me/${dedicated}`
  if (LIFF_ID) {
    if (entry === 'hub') return `https://liff.line.me/${LIFF_ID}`
    return `https://liff.line.me/${LIFF_ID}/${entry}`
  }
  return `${base}${path}`
}
