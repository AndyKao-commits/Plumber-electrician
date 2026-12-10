import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { isPreviewReadOnly, resolveSupabaseAnonKey, resolveSupabaseUrl } from './supabaseConfig'

/** Prevent the preview UI from sending mutations through its Supabase client. */
export function previewReadOnlyFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const authSession = url.pathname === '/auth/v1/token' && method === 'POST' &&
    ['password', 'refresh_token'].includes(url.searchParams.get('grant_type') ?? '')
  const authLogout = url.pathname === '/auth/v1/logout' && method === 'POST'
  if (!['GET', 'HEAD'].includes(method) && !authSession && !authLogout) {
    return Promise.reject(new Error('預覽模式僅供讀取，無法寫入正式資料'))
  }
  return fetch(input, init)
}


const url = resolveSupabaseUrl()
const anonKey = resolveSupabaseAnonKey()

export const supabaseUrl = url
export const isSupabaseConfigured = Boolean(url && anonKey)

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url!, anonKey!, isPreviewReadOnly() ? { global: { fetch: previewReadOnlyFetch } } : undefined)
  : null
