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

// Keep CI and release activation separate. CI never uses a hosted backend.
export function canonicalCandidateAllowed(input: { enabled?: string; deployment?: string; url?: string; origin?: string }) {
  return input.enabled === 'true' && input.deployment === 'ci-canonical' &&
    input.url === 'http://127.0.0.1:54321' && input.origin === 'http://127.0.0.1:18081'
}

// Hosted release must be explicitly selected for this production backend and
// the exact trusted site origin. No preview, generic flag or default origin.
export function canonicalReleaseAllowed(input:{contract?:string;deployment?:string;url?:string;origin?:string;expectedOrigin?:string}){
 if(input.contract!=='canonical-v1'||input.deployment!=='production'||input.url!==DEFAULT_SUPABASE_URL||
   !input.expectedOrigin||input.expectedOrigin!==input.origin)return false
 try{const u=new URL(input.expectedOrigin);return u.protocol==='https:'&&u.origin===input.expectedOrigin}catch{return false}
}

// The deployment build must reject the same contract mismatches that would
// block the browser, before it replaces a working production deployment.
export function assertCanonicalReleaseBuild(input: {
  contract?: string
  deployment?: string
  url?: string
  origin?: string
  anonKey?: string
  ciEnabled?: string
}): void {
  if (!input.contract || input.contract === 'legacy') return
  if (input.ciEnabled === 'true' || !input.anonKey?.trim() ||
      !canonicalReleaseAllowed({ ...input, url: input.url?.trim(), expectedOrigin: input.origin })) {
    throw new Error('Canonical workspace build requires the production deployment, exact Supabase URL, HTTPS app origin, public API key, and CI mode disabled.')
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

function releaseAllowed(){
 return canonicalReleaseAllowed({contract:import.meta.env.VITE_WORKSPACE_IDENTITY_CONTRACT,
  deployment:import.meta.env.VITE_DEPLOYMENT_ENV,url:configuredUrl(),
  origin:typeof window==='undefined'?undefined:window.location.origin,
  expectedOrigin:import.meta.env.VITE_CANONICAL_APP_ORIGIN})
}
export function isCanonicalWorkspaceCandidate(): boolean {
  return releaseAllowed() || canonicalCandidateAllowed({
    enabled: import.meta.env.VITE_CANONICAL_WORKSPACE_CI,
    deployment: import.meta.env.VITE_DEPLOYMENT_ENV,
    url: configuredUrl(),
    origin: typeof window === 'undefined' ? undefined : window.location.origin,
  })
}

export function backendConfigState() {
  const deployment = (import.meta.env.VITE_DEPLOYMENT_ENV as string | undefined)?.trim()
  const contract=import.meta.env.VITE_WORKSPACE_IDENTITY_CONTRACT
  if(contract&&contract!=='legacy'&&(!releaseAllowed()||import.meta.env.VITE_CANONICAL_WORKSPACE_CI==='true'))return 'blocked'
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

/** Password-bearing requests may use only the known CI path or the explicit,
 * validated production Supabase origin. Do not follow HTTP redirects. */
export function canonicalWorkspaceEndpoint():{url:string;headers:Record<string,string>} {
 if(backendConfigState()!=='configured'||!isCanonicalWorkspaceCandidate())throw Error('團隊服務尚未就緒')
 if(releaseAllowed()){
  const apikey=configuredKey()
  if(!apikey)throw Error('團隊服務尚未就緒')
  return {url:DEFAULT_SUPABASE_URL+'/functions/v1/workspace-session',headers:{apikey}}
 }
 return {url:'/switch',headers:{}}
}
