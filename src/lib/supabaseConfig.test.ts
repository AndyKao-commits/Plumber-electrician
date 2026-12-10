import { describe, expect, it } from 'vitest'
import { DEFAULT_SUPABASE_URL, validateBackendConfig } from './supabaseConfig'

describe('backend environment guard', () => {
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
  it('accepts explicit isolated backend and local demo only', () => {
    expect(validateBackendConfig({ deployment: 'preview', url: 'https://test.supabase.co', anonKey: 'fixture' })).toBe('configured')
    expect(validateBackendConfig({ dev: true, demo: true })).toBe('demo')
    expect(validateBackendConfig({ deployment: 'preview', dev: true, demo: true })).toBe('blocked')
    expect(validateBackendConfig({ dev: true })).toBe('blocked')
  })
})
