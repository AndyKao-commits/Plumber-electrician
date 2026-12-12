/** Production project identity; only used for explicit environment validation. */
export const DEFAULT_SUPABASE_URL = 'https://rhpzvqvkmllbdtkpouwn.supabase.co'

export function validateBackendConfig(input: {
  url?: string
  anonKey?: string
  deployment?: string
  dev?: boolean
  demo?: boolean
  previewReadOnly?: boolean
}): 'configured' | 'demo' | 'blocked' {
  const deployment = input.deployment?.trim().toLowerCase()
  const url = input.url?.trim()
  const key = input.anonKey?.trim()
  if (input.dev && input.demo && !deployment && !url && !key) return 'demo'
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

const configuredUrl = () =>
  (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ||
  (import.meta.env.SUPABASE_URL as string | undefined)?.trim()
const configuredKey = () =>
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ||
  (import.meta.env.SUPABASE_ANON_KEY as string | undefined)?.trim()

export function isPreviewReadOnly(): boolean {
  return import.meta.env.VITE_DEPLOYMENT_ENV === 'preview' && import.meta.env.VITE_PREVIEW_READ_ONLY === 'true'
}

export function backendConfigState() {
  const deployment = (import.meta.env.VITE_DEPLOYMENT_ENV as string | undefined)?.trim()
  return validateBackendConfig({
    url: configuredUrl() || (deployment === 'production' ? DEFAULT_SUPABASE_URL : undefined),
    anonKey: configuredKey(),
    deployment,
    dev: import.meta.env.DEV,
    demo: import.meta.env.VITE_ENABLE_DEMO === 'true',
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
