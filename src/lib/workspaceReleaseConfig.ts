/** Production project identity; only used for explicit environment validation. */
export const DEFAULT_SUPABASE_URL = 'https://rhpzvqvkmllbdtkpouwn.supabase.co'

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
