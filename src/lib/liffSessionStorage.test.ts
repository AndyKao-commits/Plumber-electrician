import { describe, expect, it } from 'vitest'
import { createLiffSessionStorage, LIFF_SESSION_KEY } from './liffSessionStorage'

function storage() {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value) },
    removeItem: (key: string) => { items.delete(key) },
  }
}

describe('LIFF primary session retention', () => {
  it('reopens with the existing session without extending the original deadline on refresh', () => {
    const persistent = storage()
    let time = 10
    const first = createLiffSessionStorage(persistent, storage(), () => time)
    first.setItem(LIFF_SESSION_KEY, 'initial')
    const reopened = createLiffSessionStorage(persistent, storage(), () => time)
    expect(reopened.getItem(LIFF_SESSION_KEY)).toBe('initial')
    time += 6 * 60 * 60 * 1000
    reopened.setItem(LIFF_SESSION_KEY, 'refreshed')
    time += 6 * 60 * 60 * 1000
    expect(reopened.getItem(LIFF_SESSION_KEY)).toBeNull()
  })

  it('clears the remembered session at logout and leaves other keys tab-local', () => {
    const persistent = storage()
    const first = createLiffSessionStorage(persistent, storage())
    const reopened = createLiffSessionStorage(persistent, storage())
    first.setItem('other-team', 'tab-only')
    first.setItem(LIFF_SESSION_KEY, 'login')
    expect(reopened.getItem('other-team')).toBeNull()
    first.removeItem(LIFF_SESSION_KEY)
    expect(reopened.getItem(LIFF_SESSION_KEY)).toBeNull()
  })

  it('falls back to tab storage when the WebView blocks persistence', () => {
    const denied = () => { throw new Error('Storage access denied') }
    const first = createLiffSessionStorage({getItem: denied, setItem: denied, removeItem: denied}, storage())
    first.setItem(LIFF_SESSION_KEY, 'tab-only')
    expect(first.getItem(LIFF_SESSION_KEY)).toBe('tab-only')
    first.removeItem(LIFF_SESSION_KEY)
    expect(first.getItem(LIFF_SESSION_KEY)).toBeNull()
  })
})
