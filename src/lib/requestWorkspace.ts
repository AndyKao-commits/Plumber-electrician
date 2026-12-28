const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const REQUEST_WORKSPACE_KEY = 'eg-request-workspace'
export type RequestWorkspace = { sessionId: string; organizationId: string }

export function browserSessionId(token: string): string | null {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const id: unknown = JSON.parse(atob(payload)).session_id
    return typeof id === 'string' && uuid.test(id) ? id : null
  } catch {
    return null
  }
}

export function activeRequestWorkspace(): RequestWorkspace | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(REQUEST_WORKSPACE_KEY) ?? 'null')
    if (typeof value?.sessionId === 'string' && uuid.test(value.sessionId) &&
        typeof value.organizationId === 'string' && uuid.test(value.organizationId)) {
      return { sessionId: value.sessionId, organizationId: value.organizationId }
    }
  } catch { /* Storage can be unavailable when rendering on a server. */ }
  return null
}

export function workspaceRequestFetch(url: string, workspace: RequestWorkspace): typeof fetch {
  const origin = new URL(url).origin
  return (input, init) => {
    const target = new URL(input instanceof Request ? input.url : String(input))
    if (target.origin !== origin || !/^\/(rest|functions|storage)\/v1\//.test(target.pathname)) {
      return fetch(input, init)
    }
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    const token = headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (token && browserSessionId(token) === workspace.sessionId) {
      // x-client-info is already supported by the Supabase gateway and Edge CORS.
      // This marker selects a team. The database verifies the JWT and membership.
      headers.set('x-client-info', 'eg-workspace/' + workspace.organizationId)
    }
    return fetch(input, { ...init, headers })
  }
}
