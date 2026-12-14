import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { stopPhoneNotificationsOnLogout, phoneNotificationSupport, decodePublicKey } from './phoneNotifications'

describe('device notification lifecycle', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { isSecureContext: true, PushManager: {}, Notification: {}, matchMedia: () => ({ matches: false }) })
    vi.stubGlobal('navigator', { userAgent: 'iPhone', platform: 'iPhone', maxTouchPoints: 1 })
  })
  afterEach(() => vi.unstubAllGlobals())
  it('explains the iPhone home screen requirement', () => {
    expect(phoneNotificationSupport()).toContain('加入主畫面')
  })
  it('does not block logout when push is unsupported', async () => {
    await expect(stopPhoneNotificationsOnLogout()).resolves.toBeUndefined()
  })
  it('revokes the device subscription on logout without another data write', async () => {
    const unsubscribe = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ unsubscribe }) } }) } })
    await stopPhoneNotificationsOnLogout()
    expect(unsubscribe).toHaveBeenCalledOnce()
  })
  it('does not silently leave notifications enabled when revocation fails', async () => {
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ unsubscribe: async () => false }) } }) } })
    await expect(stopPhoneNotificationsOnLogout()).rejects.toThrow('關閉本機通知')
  })
  it('decodes the VAPID URL-safe public key', () => {
    expect([...decodePublicKey('AQID-_8')]).toEqual([1, 2, 3, 251, 255])
  })
})
