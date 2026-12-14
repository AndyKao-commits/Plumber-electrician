import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { isPreviewReadOnly } from '@/lib/supabaseConfig'
import { activePushRegistration, disablePhoneNotifications, enablePhoneNotifications, ownsSubscription, phoneNotificationSupport } from '@/lib/phoneNotifications'

export function PhoneNotificationSettings({ userId }: { userId: string }) {
  const [loading, setLoading] = useState(true)
  const [enabled, setEnabled] = useState(false)
  const [publicKey, setPublicKey] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [reload, setReload] = useState(0)
  const unsupported = phoneNotificationSupport()
  const preview = isPreviewReadOnly()

  useEffect(() => {
    let cancelled = false
    void (async () => {
      if (unsupported || preview || !supabase) return
      const registration = await activePushRegistration()
      const subscription = await registration.pushManager.getSubscription()
      const own = subscription ? await ownsSubscription(subscription) : false
      if (!cancelled) setEnabled(own && Notification.permission === 'granted')
      const { data, error } = await supabase.functions.invoke('web-push-reminders', { body: { action: 'config' } })
      if (error) throw new Error('通知服務尚未就緒，請稍後再試。')
      if (!cancelled) setPublicKey(data?.enabled && typeof data.publicKey === 'string' ? data.publicKey : '')
    })().catch(error => {
      if (!cancelled) setError(error instanceof Error ? error.message : '無法載入通知設定。')
    }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [userId, unsupported, preview, reload])

  async function toggle() {
    if (lock.current) return
    if (enabled && !window.confirm('要關閉這台裝置的平日提醒嗎？')) return
    lock.current = true
    setBusy(true)
    setError('')
    setMessage('')
    try {
      if (enabled) await disablePhoneNotifications()
      else await enablePhoneNotifications(publicKey)
      setEnabled(!enabled)
      setMessage(enabled ? '已關閉本機通知。' : '已開啟！週一至週五將在三個時段提醒你。')
    } catch (error) {
      setError(error instanceof Error ? error.message : '操作未完成，請確認網路後再試。')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return <section className="panel stack" aria-labelledby="phone-notification-heading">
    <strong id="phone-notification-heading">手機提醒</strong>
    <p style={{ margin: 0 }}>週一至週五・台灣時間</p>
    <ul style={{ margin: 0, paddingLeft: 24 }}>
      <li>07:30　早安鼓勵，提醒上班打卡</li>
      <li>12:00　吃飯休息，下午繼續加油</li>
      <li>17:00　辛苦了，提醒下班打卡</li>
    </ul>
    <p className="muted" style={{ margin: 0 }}>每天輪替不同句子。提醒不會自動打卡；實際送達時間受網路與手機通知設定影響。</p>
    {unsupported || preview ? <p role="status">{preview ? '預覽模式不開放啟用通知，請從正式網站操作。' : unsupported}</p>
      : loading ? <p role="status">載入通知設定中…</p> : <>
        <p role="status">{enabled ? '本機通知已開啟' : '本機通知未開啟'}{!publicKey ? '・通知服務尚未開放' : ''}</p>
        <button className="btn btn-steel" style={{ minHeight: 48 }} disabled={busy || (!publicKey && !enabled)} onClick={() => void toggle()}>
          {busy ? '處理中…' : enabled ? '關閉本機通知' : '啟用本機通知'}
        </button>
      </>}
    {message ? <p role="status">{message}</p> : null}
    {error ? <><p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>
      <button className="btn btn-ghost" style={{ minHeight: 48 }} disabled={busy} onClick={() => { setLoading(true); setEnabled(false); setPublicKey(''); setError(''); setReload(value => value + 1) }}>重新確認狀態</button></> : null}
    <p className="muted" style={{ margin: 0 }}>只通知已啟用的裝置。登出後需重新啟用；週末不通知，平日國定假日仍會提醒。</p>
  </section>
}
