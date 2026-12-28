// Forward only the workspace selector used by the web client. It grants no
// authority by itself; caller RLS and service RPCs validate it against Auth.
export function workspaceRequestHeaders(req: Request): Record<string, string> {
 const selector = req.headers.get('x-client-info')
 return selector?.startsWith('eg-workspace/') ? { 'x-client-info': selector } : {}
}
