/** Production project identity; only used for explicit environment validation. */
export const DEFAULT_SUPABASE_URL = 'https://rhpzvqvkmllbdtkpouwn.supabase.co'

export function validateBackendConfig(input: {
  url?: string
  anonKey?: string
  deployment?: string
  previewReadOnly?: boolean
}): 'configured' | 'blocked' {
  const deployment = input.deployment?.trim().toLowerCase()
  const url = input.url?.trim()
  const key = input.anonKey?.trim()
  if (!url || !key) return 'blocked'
  try {
    const parsed = new URL(url)
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) return 'blocked'
    if (deployment !== 'production' && parsed.hostname.toLowerCase().replace(/\.$/, '') === new URL(DEFAULT_SUPABASE_URL).hostname && !(deployment === 'preview' && input.previewReadOnly)) return 'blocked'
    return 'configured'
  } catch {
    return 'blocked'
  }
}

// The canonical session contract is a disposable CI candidate, not a hosted
// feature flag. Exact origin + local backend + dedicated deployment are required.
export function canonicalCandidateAllowed(input: { enabled?: string; deployment?: string; url?: string; origin?: string }) {
  return input.enabled === 'true' && input.deployment === 'ci-canonical' &&
    input.url === 'http://127.0.0.1:54321' && input.origin === 'http://127.0.0.1:18081'
}

const configuredUrl = () =>
  (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ||
  (import.meta.env.SUPABASE_URL as string | undefined)?.trim()
const configuredKey = () =>
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ||
  (import.meta.env.SUPABASE_ANON_KEY as string | undefined)?.trim()

export function isPreviewReadOnly(): boolean {
  return import.meta.env.VITE_DEPLOYMENT_ENV === 'preview' && import.meta.env.VITE_PREVIEW_READ_ONLY === 'true'
}

export function isCanonicalWorkspaceCandidate(): boolean {
  return canonicalCandidateAllowed({
    enabled: import.meta.env.VITE_CANONICAL_WORKSPACE_CI,
    deployment: import.meta.env.VITE_DEPLOYMENT_ENV,
    url: configuredUrl(),
    origin: typeof window === 'undefined' ? undefined : window.location.origin,
  })
}

export function backendConfigState() {
  const deployment = (import.meta.env.VITE_DEPLOYMENT_ENV as string | undefined)?.trim()
  if ((import.meta.env.VITE_CANONICAL_WORKSPACE_CI === 'true' || deployment === 'ci-canonical') &&
      !isCanonicalWorkspaceCandidate()) return 'blocked'
  return validateBackendConfig({
    url: configuredUrl() || (deployment === 'production' ? DEFAULT_SUPABASE_URL : undefined),
    anonKey: configuredKey(),
    deployment,
    previewReadOnly: isPreviewReadOnly(),
  })
}

export function resolveSupabaseUrl(): string | undefined {
  if (backendConfigState() !== 'configured') return undefined
  return configuredUrl() || DEFAULT_SUPABASE_URL
}

export function resolveSupabaseAnonKey(): string | undefined {
  return backendConfigState() === 'configured' ? configuredKey() : undefined
}
