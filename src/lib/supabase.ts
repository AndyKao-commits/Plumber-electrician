import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { isCanonicalWorkspaceCandidate, isPreviewReadOnly, resolveSupabaseAnonKey, resolveSupabaseUrl } from './supabaseConfig'

import { isAuthenticatedLiffDocument } from './liffApp'
import { createLiffSessionStorage, LIFF_SESSION_KEY } from './liffSessionStorage'

/** Limit preview mutations to manager-controlled NLP tables; RLS remains authoritative. */
export function previewReadOnlyFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const authSession = url.pathname === '/auth/v1/token' && method === 'POST' &&
    ['password', 'refresh_token'].includes(url.searchParams.get('grant_type') ?? '')
  const authLogout = url.pathname === '/auth/v1/logout' && method === 'POST'
  const nlpManagementWrite = /^\/rest\/v1\/(nlp_rules|nlp_training_cases|nlp_unknown_phrases)$/.test(url.pathname) &&
    ['POST', 'PATCH', 'DELETE'].includes(method)
  const platformCheck=url.pathname==='/rest/v1/rpc/workspace_platform_operator' && method==='POST'
  if (!['GET', 'HEAD'].includes(method) && !authSession && !authLogout && !nlpManagementWrite && !platformCheck) {
    return Promise.reject(new Error('預覽模式僅允許語意培訓資料修改，無法寫入正式業務資料'))
  }
  return fetch(input, init)
}


const url = resolveSupabaseUrl()
const anonKey = resolveSupabaseAnonKey()

export const supabaseUrl = url
export const isSupabaseConfigured = Boolean(url && anonKey)

// A switched team has its own immutable Auth subject and tab-local storage
// key. Never replace the active client token while old queries are running.
export const WORKSPACE_SESSION_KEY='eg-workspace-session-key'
const sessionKeyPattern=/^eg-workspace-[0-9a-f-]{36}$/
function tabKey(): string|null {
  if (typeof window==='undefined') return null
  try { const key=sessionStorage.getItem(WORKSPACE_SESSION_KEY); return key && sessionKeyPattern.test(key)?key:null }
  catch { return null }
}
export function createWorkspaceClient(key:string):SupabaseClient {
  if (!url || !anonKey || !sessionKeyPattern.test(key) || isPreviewReadOnly()) throw new Error('無法建立團隊工作階段')
  return createClient(url,anonKey,{auth:{storage:sessionStorage,storageKey:key,detectSessionInUrl:false}})
}
const candidate = isCanonicalWorkspaceCandidate()
function candidateTabKey(): string {
  const existing=tabKey()
  if(existing)return existing
  const key='eg-workspace-'+crypto.randomUUID()
  // Ordinary web sessions and switched team sessions stay tab-local.
  // No fallback to default shared localStorage on storage failure.
  sessionStorage.setItem(WORKSPACE_SESSION_KEY,key)
  return key
}
const inLiff=candidate && isSupabaseConfigured && isAuthenticatedLiffDocument()
const liffStorage=(() => {
  if (!inLiff) return null
  try { return createLiffSessionStorage(window.localStorage, window.sessionStorage) }
  catch { return null }
})()
const useLiffSession=liffStorage!==null && !tabKey()
const activeTabKey=useLiffSession||isPreviewReadOnly()?null:candidate&&isSupabaseConfigured?candidateTabKey():tabKey()
export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? useLiffSession ? createClient(url!, anonKey!, {auth:{storage:liffStorage,storageKey:LIFF_SESSION_KEY,detectSessionInUrl:false}})
    : activeTabKey ? createWorkspaceClient(activeTabKey) : createClient(url!, anonKey!, isPreviewReadOnly() ? { global: { fetch: previewReadOnlyFetch } } : undefined)
  : null

export function clearRememberedLiffSession(): void {
  liffStorage?.removeItem(LIFF_SESSION_KEY)
}

