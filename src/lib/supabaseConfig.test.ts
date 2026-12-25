import { describe, expect, it, vi } from 'vitest'
import { assertCanonicalReleaseBuild } from './workspaceReleaseConfig'
import { backendConfigState, canonicalCandidateAllowed, canonicalReleaseAllowed, canonicalWorkspaceEndpoint, DEFAULT_SUPABASE_URL, validateBackendConfig } from './supabaseConfig'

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
  it('only enables the canonical candidate on the exact disposable origin and backend', () => {
    const config={enabled:'true',deployment:'ci-canonical',url:'http://127.0.0.1:54321',origin:'http://127.0.0.1:18081'}
    expect(canonicalCandidateAllowed(config)).toBe(true)
    for(const change of [{enabled:'false'},{deployment:'production'},{url:DEFAULT_SUPABASE_URL},{origin:'https://example.com'},{url:'http://127.0.0.1:54321/'},{origin:'http://localhost:18081'}]){
      expect(canonicalCandidateAllowed({...config,...change})).toBe(false)
    }
    try {
      vi.stubEnv('VITE_CANONICAL_WORKSPACE_CI','true')
      vi.stubEnv('VITE_DEPLOYMENT_ENV','production')
      vi.stubEnv('VITE_SUPABASE_URL',DEFAULT_SUPABASE_URL)
      vi.stubEnv('VITE_SUPABASE_ANON_KEY','fixture')
      expect(backendConfigState()).toBe('blocked')
    } finally {vi.unstubAllEnvs()}
  })
  it('requires explicit hosted contract, exact production origin/backend, and no CI flag',()=>{
    const origin='https://fixture.invalid'
    const config={contract:'canonical-v1',deployment:'production',url:DEFAULT_SUPABASE_URL,origin,expectedOrigin:origin}
    expect(canonicalReleaseAllowed(config)).toBe(true)
    for(const change of [{contract:'true'},{deployment:'preview'},{url:'https://another.invalid'},{origin:origin+'/path'},{expectedOrigin:undefined},{origin:'http://fixture.invalid',expectedOrigin:'http://fixture.invalid'}]){
      expect(canonicalReleaseAllowed({...config,...change})).toBe(false)
    }
    try{
      vi.stubGlobal('window',{location:{origin}})
      vi.stubEnv('VITE_DEPLOYMENT_ENV','production')
      vi.stubEnv('VITE_WORKSPACE_IDENTITY_CONTRACT','canonical-v1')
      vi.stubEnv('VITE_CANONICAL_APP_ORIGIN',origin)
      vi.stubEnv('VITE_CANONICAL_WORKSPACE_CI','')
      vi.stubEnv('VITE_SUPABASE_URL',DEFAULT_SUPABASE_URL)
      vi.stubEnv('VITE_SUPABASE_ANON_KEY','fixture')
      expect(canonicalWorkspaceEndpoint()).toEqual({url:DEFAULT_SUPABASE_URL+'/functions/v1/workspace-session',headers:{apikey:'fixture'}})
      vi.stubEnv('VITE_CANONICAL_WORKSPACE_CI','true')
      expect(backendConfigState()).toBe('blocked')
      expect(()=>canonicalWorkspaceEndpoint()).toThrow()
      vi.stubEnv('VITE_CANONICAL_WORKSPACE_CI','')
      vi.stubEnv('VITE_WORKSPACE_IDENTITY_CONTRACT','typo')
      expect(backendConfigState()).toBe('blocked')
    }finally{vi.unstubAllEnvs();vi.unstubAllGlobals()}
  })
  it('rejects a hosted build that would block the production browser', () => {
    const config = {
      contract: 'canonical-v1',
      deployment: 'production',
      url: DEFAULT_SUPABASE_URL,
      origin: 'https://fixture.invalid',
      anonKey: 'fixture',
    }
    expect(() => assertCanonicalReleaseBuild(config)).not.toThrow()
    expect(() => assertCanonicalReleaseBuild({ contract: 'legacy' })).not.toThrow()
    for (const change of [
      { contract: 'canonical-v2' },
      { deployment: 'preview' },
      { url: 'https://other.supabase.co' },
      { origin: 'https://fixture.invalid/login' },
      { origin: 'http://fixture.invalid' },
      { origin: '' },
      { anonKey: ' ' },
      { ciEnabled: 'true' },
    ]) {
      expect(() => assertCanonicalReleaseBuild({ ...config, ...change })).toThrow('Canonical workspace build')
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
