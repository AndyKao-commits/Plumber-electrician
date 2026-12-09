/** The browser state is a preflight check; every write also uses its request guard. */
export function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false
}
