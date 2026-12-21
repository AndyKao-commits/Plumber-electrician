import { describe, expect, it, vi } from 'vitest'
import { backendConfigState, DEFAULT_SUPABASE_URL, validateBackendConfig } from './supabaseConfig'

describe('backend environment guard', () => {
  it('ignores obsolete demo opt-in and fails closed without a backend', () => {
    try {
      for (const key of ['VITE_DEPLOYMENT_ENV', 'VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'SUPABASE_URL', 'SUPABASE_ANON_KEY']) vi.stubEnv(key, '')
      vi.stubEnv('VITE_ENABLE_DEMO', 'true')
      expect(backendConfigState()).toBe('blocked')
    } finally {
      vi.unstubAllEnvs()
    }
  })
  it('blocks absent URL or key', () => {
    expect(validateBackendConfig({ deployment: 'preview', anonKey: 'fixture' })).toBe('blocked')
    expect(validateBackendConfig({ deployment: 'preview', url: 'https://test.supabase.co' })).toBe('blocked')
  })
  it('blocks production URL outside production', () => {
    expect(validateBackendConfig({ deployment: 'preview', url: DEFAULT_SUPABASE_URL, anonKey: 'fixture' })).toBe('blocked')
    expect(validateBackendConfig({ url: DEFAULT_SUPABASE_URL, anonKey: 'fixture' })).toBe('blocked')
    expect(validateBackendConfig({ deployment: 'production', url: DEFAULT_SUPABASE_URL, anonKey: 'fixture' })).toBe('configured')
    expect(validateBackendConfig({ deployment: 'preview', url: DEFAULT_SUPABASE_URL, anonKey: 'fixture', previewReadOnly: true })).toBe('configured')
    expect(validateBackendConfig({ deployment: 'development', url: DEFAULT_SUPABASE_URL, anonKey: 'fixture', previewReadOnly: true })).toBe('blocked')
  })
  it('accepts explicit isolated backend; missing configuration fails closed', () => {
    expect(validateBackendConfig({ deployment: 'preview', url: 'https://test.supabase.co', anonKey: 'fixture' })).toBe('configured')
    expect(validateBackendConfig({})).toBe('blocked')
    expect(validateBackendConfig({ deployment: 'preview' })).toBe('blocked')
  })
})
