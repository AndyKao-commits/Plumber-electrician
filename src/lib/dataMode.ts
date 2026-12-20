import { isSupabaseConfigured } from './supabase'

/** The website requires a configured Supabase backend. */
export function isFormalMode(): boolean {
  return isSupabaseConfigured
}

export function dataModeLabel(): 'Supabase 正式模式' | '系統連線設定異常' {
  return isFormalMode() ? 'Supabase 正式模式' : '系統連線設定異常'
}
