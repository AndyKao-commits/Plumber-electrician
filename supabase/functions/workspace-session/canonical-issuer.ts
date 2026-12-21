// Candidate orchestration; deliberately NOT imported by the production entrypoint.
// The implementation of the trusted Auth/DB adapter is the next release gate.
// Never log the incoming or newly minted credentials.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Principal = {accountId:string;sessionId:string;assurance:"aal1"|"aal2"}
type Target = {profileId:string;organizationId:string}
type Credentials = {accessToken:string;refreshToken:string}
type Dependencies = {
  verify:(accessToken:string)=>Promise<Principal|null>
  // Cleanup only: verify token identity independently of MFA eligibility.
  verifyIdentity?:(accessToken:string)=>Promise<Principal|null>
  resolve:(source:Principal,organizationId:string|null)=>Promise<Target|null>
  // Must obtain a fresh same-account session in a server-only client. Never
  // refresh the existing session or hand the new token to a client here.
  issueFresh:(accountId:string,source?:Principal)=>Promise<Credentials>
  // Must atomically validate the source session, new session, account,
  // membership and requested org immediately before binding once.
  bind:(source:Principal,fresh:Principal,target:Target)=>Promise<string|null>
  // Local session revocation only. Never global sign-out.
  revokeFresh:(accessToken:string)=>Promise<void>
}
function validPrincipal(value:Principal|null):value is Principal {
  return !!value && uuid.test(value.accountId) && uuid.test(value.sessionId) && (value.assurance==="aal1"||value.assurance==="aal2")
}
export async function issueCanonicalWorkspaceSession(
  accessToken:string,organizationId:string|null,deps:Dependencies,
):Promise<(Credentials & Target)|null> {
  let fresh:Credentials|undefined
  let verifiedFresh=false
  try {
    if (!accessToken || (organizationId!==null && !uuid.test(organizationId))) return null
    const source=await deps.verify(accessToken)
    if (!validPrincipal(source)) return null
    const target=await deps.resolve(source,organizationId)
    if (!target || !uuid.test(target.profileId) || !uuid.test(target.organizationId)
      || (organizationId!==null && target.organizationId!==organizationId)) return null
    fresh=await deps.issueFresh(source.accountId,source)
    if (!fresh.accessToken || !fresh.refreshToken || fresh.accessToken===accessToken) return null
    const principal=await deps.verify(fresh.accessToken)
    // Never rebind or revoke the original session or any other account.
    if (!validPrincipal(principal) || principal.accountId!==source.accountId
      || principal.sessionId===source.sessionId || principal.assurance!==source.assurance) {
      // A verified but now-ineligible token (for example, MFA enrolled
      // during reauth) must not be delivered. Revoke only a proven fresh
      // session for the same account, never the original or a foreign one.
      const identity=await deps.verifyIdentity?.(fresh.accessToken)
      verifiedFresh=!!identity&&validPrincipal(identity)&&identity.accountId===source.accountId&&identity.sessionId!==source.sessionId
      return null
    }
    verifiedFresh=true
    const bound=await deps.bind(source,principal,target)
    if (bound!==target.profileId) return null
    verifiedFresh=false
    // Only now can the caller receive the session credentials.
    return {...fresh,...target}
  } catch {
    return null
  } finally {
    if (verifiedFresh && fresh) {
      try { await deps.revokeFresh(fresh.accessToken) } catch { /* deny even if cleanup fails */ }
    }
  }
}
