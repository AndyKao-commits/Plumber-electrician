import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { isPreviewReadOnly, resolveSupabaseAnonKey, resolveSupabaseUrl } from './supabaseConfig'

/** Limit preview mutations to manager-controlled NLP tables; RLS remains authoritative. */
export function previewReadOnlyFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const authSession = url.pathname === '/auth/v1/token' && method === 'POST' &&
    ['password', 'refresh_token'].includes(url.searchParams.get('grant_type') ?? '')
  const authLogout = url.pathname === '/auth/v1/logout' && method === 'POST'
  const nlpManagementWrite = /^\/rest\/v1\/(nlp_rules|nlp_training_cases|nlp_unknown_phrases)$/.test(url.pathname) &&
    ['POST', 'PATCH', 'DELETE'].includes(method)
  if (!['GET', 'HEAD'].includes(method) && !authSession && !authLogout && !nlpManagementWrite) {
    return Promise.reject(new Error('預覽模式僅允許語意培訓資料修改，無法寫入正式業務資料'))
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
