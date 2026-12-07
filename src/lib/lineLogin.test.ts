import { afterEach, describe, expect, it, vi } from 'vitest'
import { getLineLoginExchangeUrl } from './lineLogin'
import { DEFAULT_SUPABASE_URL } from './supabaseConfig'

afterEach(() => vi.unstubAllEnvs())

describe('LINE exchange uses the validated backend', () => {
  it('blocks missing preview URL', () => {
    vi.stubEnv('VITE_DEPLOYMENT_ENV', 'preview')
    vi.stubEnv('VITE_SUPABASE_URL', '')
    vi.stubEnv('SUPABASE_URL', '')
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fixture')
    expect(() => getLineLoginExchangeUrl()).toThrow(/系統連線設定異常/)
  })
  it('blocks explicit production backend in preview', () => {
    vi.stubEnv('VITE_DEPLOYMENT_ENV', 'preview')
    vi.stubEnv('VITE_SUPABASE_URL', DEFAULT_SUPABASE_URL)
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fixture')
    expect(() => getLineLoginExchangeUrl()).toThrow(/系統連線設定異常/)
  })
  it('uses the configured isolated backend', () => {
    vi.stubEnv('VITE_DEPLOYMENT_ENV', 'preview')
    vi.stubEnv('VITE_SUPABASE_URL', 'https://test.supabase.co/')
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fixture')
    expect(getLineLoginExchangeUrl()).toBe('https://test.supabase.co/functions/v1/line-login-exchange')
  })
})
