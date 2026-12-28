export const LIFF_SESSION_KEY = 'eg-canonical-liff-auth'
const expiryKey = LIFF_SESSION_KEY + '-expires-at'
const lifetime = 12 * 60 * 60 * 1000
type StorageAccess = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** One primary session for the validated LINE WebView. Refreshes do not extend retention. */
export function createLiffSessionStorage(persistent: StorageAccess, tab: StorageAccess, now = Date.now): StorageAccess {
  return {
    getItem(key) {
      if (key !== LIFF_SESSION_KEY) return tab.getItem(key)
      try {
        const expiry = Number(persistent.getItem(expiryKey))
        if (Number.isFinite(expiry) && expiry > now()) {
          const value = persistent.getItem(key)
          if (value !== null) return value
        }
        persistent.removeItem(key)
        persistent.removeItem(expiryKey)
      } catch { /* Storage restrictions must not prevent tab-local login. */ }
      return tab.getItem(key)
    },
    setItem(key, value) {
      if (key === LIFF_SESSION_KEY) {
        try {
          const expiry = Number(persistent.getItem(expiryKey))
          if (!Number.isFinite(expiry) || expiry <= now()) persistent.setItem(expiryKey, String(now() + lifetime))
          persistent.setItem(key, value)
          tab.removeItem(key)
          return
        } catch { /* Fall back to this tab when persistence is unavailable. */ }
      }
      tab.setItem(key, value)
    },
    removeItem(key) {
      tab.removeItem(key)
      if (key !== LIFF_SESSION_KEY) return
      try {
        persistent.removeItem(key)
        persistent.removeItem(expiryKey)
      } catch { /* The Auth service still handles revocation. */ }
    },
  }
}
