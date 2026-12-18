import { useEffect, useRef, useState } from 'react'
import { LiffFrame } from '@/components/LiffFrame'
import { WorkIcon } from '@/components/WorkIcon'
import { hasFeature } from '@/domain/featureAccess'
import { useUser } from '@/hooks/useUser'
import { isFormalMode } from '@/lib/dataMode'
import { toUserMessage } from '@/lib/errors'
import { localDb } from '@/lib/localDb'
import { beginOnlineOperation } from '@/lib/onlineOperation'
import { reverseGeocode } from '@/lib/reverseGeocode'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { formatTaipei } from '@/lib/time'

type Phase = 'locating' | 'ready' | 'saving' | 'done' | 'error'
type LocationFix = {
  latitude: number
  longitude: number
  address: string | null
  label: string
  recordedAt: string
  attendanceId: string
}

function readGps(): Promise<GeolocationPosition> {
  if (!navigator.geolocation) return Promise.reject(new Error('此裝置不支援定位'))
  const tryOnce = (highAccuracy: boolean, timeout: number) =>
    new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: highAccuracy,
        timeout,
        maximumAge: highAccuracy ? 0 : 60_000,
      })
    })
  return tryOnce(true, 15000).catch(() => tryOnce(false, 20000))
}

function geoErrorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = Number((err as GeolocationPositionError).code)
    if (code === 1) return '請允許位置權限後再按「再試一次」'
    if (code === 2) return '讀不到位置，請到空曠處或開啟手機定位後再試'
    if (code === 3) return '定位逾時，請再試一次'
  }
  return toUserMessage(err, '定位失敗，請再試一次')
}

export function LiffLocationPage() {
  const { user } = useUser()
  const formal = isFormalMode()
  const runId = useRef(0)
  const savingRef = useRef(false)
  const [phase, setPhase] = useState<Phase>('locating')
  const [error, setError] = useState<string | null>(null)
  const [summary, setSummary] = useState<string | null>(null)
  const [fix, setFix] = useState<LocationFix | null>(null)
  const [nonce, setNonce] = useState(0)
  const allowed = hasFeature(user, 'attendance')
  const userId = user?.id
  const organizationId = user?.organizationId

  useEffect(() => {
    if (!user || !allowed) return
    const myRun = ++runId.current
    let cancelled = false
    const connection = beginOnlineOperation()
    async function locate() {
      setPhase('locating')
      setError(null)
      setSummary(null)
      setFix(null)
      try {
        connection.assertConnected()
        const open = formal
          ? await supabaseRepos.getOpenAttendance(user!.id, connection.assertConnected)
          : localDb.getOpenAttendance(user!.id)
        if (cancelled || myRun !== runId.current) return
        if (!open) throw new Error('請先上班打卡，再紀錄施工地點')
        const pos = await readGps()
        if (cancelled || myRun !== runId.current) return
        connection.assertConnected()
        const latitude = pos.coords.latitude
        const longitude = pos.coords.longitude
        let address: string | null = null
        let label = '目前位置'
        try {
          const geo = await reverseGeocode(latitude, longitude)
          address = geo?.address ?? null
          label = geo?.label || address || label
        } catch {
          // 地址僅供顯示，GPS 座標以裝置回傳為準。
        }
        if (cancelled || myRun !== runId.current) return
        setFix({
          latitude, longitude, address, label,
          recordedAt: new Date(pos.timestamp).toISOString(),
          attendanceId: open.id,
        })
        setPhase('ready')
      } catch (err) {
        if (cancelled || myRun !== runId.current) return
        setError(geoErrorMessage(err))
        setPhase('error')
      } finally {
        connection.dispose()
      }
    }
    void locate()
    return () => {
      cancelled = true
      connection.dispose()
    }
  }, [userId, organizationId, formal, nonce, allowed])

  async function onConfirm() {
    if (!user || !allowed || !fix || phase !== 'ready' || savingRef.current) return
    savingRef.current = true
    setError(null)
    setPhase('saving')
    const connection = beginOnlineOperation()
    try {
      connection.assertConnected()
      if (Date.now() - new Date(fix.recordedAt).getTime() > 5 * 60_000) {
        throw new Error('定位已超過 5 分鐘，請重新定位。')
      }
      const open = formal
        ? await supabaseRepos.getOpenAttendance(user.id, connection.assertConnected)
        : localDb.getOpenAttendance(user.id)
      if (!open || open.id !== fix.attendanceId) {
        throw new Error('出勤狀態已變更，請重新定位。')
      }
      connection.assertConnected()
      const saved = formal
        ? await supabaseRepos.createLocationCheckin(user, {
            label: fix.label,
            address: fix.address,
            latitude: fix.latitude,
            longitude: fix.longitude,
            source: 'web_gps',
            expectedAttendanceId: open.id,
            assertConnected: connection.assertConnected,
            recordedAt: fix.recordedAt,
          })
        : (() => {
            const row = {
              id: crypto.randomUUID(),
              organizationId: user.organizationId,
              userId: user.id,
              recordedAt: fix.recordedAt,
              source: 'web_gps' as const,
              siteId: null,
              label: fix.label,
              address: fix.address,
              latitude: fix.latitude,
              longitude: fix.longitude,
              note: null,
              attendanceId: open.id,
            }
            localDb.saveLocationCheckin(row)
            return row
          })()
      setSummary(`${formatTaipei(saved.recordedAt, 'HH:mm')} · ${saved.address?.trim() || saved.label || fix.label}`)
      setPhase('done')
    } catch (err) {
      setError(geoErrorMessage(err))
      setPhase('error')
    } finally {
      savingRef.current = false
      connection.dispose()
    }
  }

  return (
    <LiffFrame title="紀錄地點" liffEntry="location" feature="attendance">
      <section className="panel stack liff-location-card">
        {phase === 'locating' && <div className="liff-location-visual" role="status"><span><WorkIcon name="pin" /></span><strong>定位中…</strong><small>請允許使用位置權限</small></div>}
        {phase === 'ready' && fix && <>
          <div className="liff-location-visual"><span><WorkIcon name="pin" /></span><strong>GPS 定位完成</strong><small>{fix.latitude.toFixed(5)}, {fix.longitude.toFixed(5)}</small></div>
          <div className="liff-clock-info"><div><WorkIcon name="pin" /><span><strong>目前位置（GPS）</strong><small>{fix.address || '暫時無法解析地址'}</small></span></div><div><WorkIcon name="clock" /><span><strong>定位時間</strong><small>{formatTaipei(fix.recordedAt, 'M 月 d 日 HH:mm')}</small></span></div></div>
          <button type="button" className="btn btn-primary liff-large-action" onClick={()=>void onConfirm()}><WorkIcon name="pin" /> 確認紀錄</button>
          <button type="button" className="btn btn-ghost" onClick={()=>setNonce(n=>n+1)}><WorkIcon name="restore" /> 重新定位</button>
        </>}
        {phase === 'saving' && <div className="liff-location-visual" role="status"><span><WorkIcon name="pin" /></span><strong>寫入中…</strong></div>}
        {phase === 'done' && <div className="liff-location-result" role="status"><span className="liff-state-icon"><WorkIcon name="check" /></span><strong>地點已紀錄</strong><p>{summary}</p></div>}
        {phase === 'error' && <><div className="liff-location-visual is-error" role="alert"><span><WorkIcon name="pin" /></span><strong>無法完成定位</strong><p>{error}</p></div><button type="button" className="btn btn-primary liff-large-action" onClick={()=>setNonce(n=>n+1)}><WorkIcon name="restore" /> 再試一次</button></>}
      </section>
    </LiffFrame>
  )
}
