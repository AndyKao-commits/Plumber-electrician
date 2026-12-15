import { supabase } from '@/lib/supabase'
import { runOnlineOperation } from '@/lib/onlineOperation'

export function phoneNotificationSupport(): string | null {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const standalone = window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
  if (ios && !standalone) return 'iPhone／iPad 請先用 Safari 開啟網站，點「分享」→「加入主畫面」，再從主畫面開啟。'
  if (!window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return '此瀏覽器尚不支援手機通知，請改用支援通知的瀏覽器。'
  }
  return null
}

export async function activePushRegistration(): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.getRegistration('/')
  if (!registration?.active) throw new Error('通知服務準備中，請稍後重新整理再試一次。')
  return registration
}

export function decodePublicKey(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(base64 + '='.repeat((4 - base64.length % 4) % 4)), char => char.charCodeAt(0))
}

export async function ownsSubscription(subscription: PushSubscription): Promise<boolean> {
  if (!supabase) return false
  const { data, error } = await supabase.from('web_push_subscriptions').select('id')
    .eq('endpoint', subscription.endpoint).maybeSingle()
  if (error) throw new Error('無法確認通知狀態，請確認網路後重新整理。')
  return Boolean(data)
}

export async function enablePhoneNotifications(publicKey: string): Promise<void> {
  return runOnlineOperation(async assertConnected => {
    if (!supabase) throw new Error('通知功能尚未開放。')
    // Must be the first await: Safari requires a direct button gesture for the permission prompt.
    const permission = await Notification.requestPermission().catch(() => { throw new Error('無法取得通知權限，請從手機設定確認後再試。') })
    if (permission !== 'granted') throw new Error('尚未允許通知，請到手機或瀏覽器設定開啟工程管家的通知權限。')
    assertConnected()
    const registration = await activePushRegistration()
    const old = await registration.pushManager.getSubscription()
    if (old) {
      // A fresh subscription also prevents a shared device from reusing another account's endpoint.
      assertConnected()
      const { error } = await supabase.from('web_push_subscriptions').delete().eq('endpoint', old.endpoint)
      if (error) throw new Error('無法更新通知設定，請確認網路後再試。')
      if (!await old.unsubscribe()) throw new Error('無法更新此裝置的通知，請重新整理後再試。')
    }
    assertConnected()
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodePublicKey(publicKey) })
      .catch(() => { throw new Error('此裝置暫時無法啟用通知，請確認通知權限與網路後再試。') })
    try {
      assertConnected()
      const keys = subscription.toJSON().keys
      if (!keys?.p256dh || !keys.auth) throw new Error('invalid_subscription')
      const { error } = await supabase.from('web_push_subscriptions').insert({ endpoint: subscription.endpoint, ...keys })
      if (error) throw error
    } catch {
      // No offline queue or silent retry. Revoke a newly created browser subscription on failure.
      await subscription.unsubscribe().catch(() => false)
      throw new Error('通知啟用未完成，請確認網路後重新操作。')
    }
  })
}

export async function disablePhoneNotifications(): Promise<void> {
  return runOnlineOperation(async assertConnected => {
    if (!supabase) throw new Error('通知功能尚未開放。')
    const registration = await activePushRegistration()
    const subscription = await registration.pushManager.getSubscription()
    if (!subscription) return
    assertConnected()
    const { error } = await supabase.from('web_push_subscriptions').delete().eq('endpoint', subscription.endpoint)
    if (error) throw new Error('關閉通知尚未確認成功，請確認網路後再試。')
    if (!await subscription.unsubscribe()) throw new Error('已停止排程通知；請到手機設定關閉通知權限，完成此裝置的取消訂閱。')
  })
}

/** Revoking the device subscription is sufficient even if the server is temporarily unreachable. */
export async function stopPhoneNotificationsOnLogout(): Promise<void> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return
  const registration = await navigator.serviceWorker.getRegistration('/')
  const subscription = await registration?.pushManager.getSubscription()
  if (!subscription) return
  if (!await subscription.unsubscribe()) throw new Error('請先在個人中心關閉本機通知，再登出。')
  // Invalidated endpoints are removed by the dispatcher on 404/410. No deferred writes.
}
