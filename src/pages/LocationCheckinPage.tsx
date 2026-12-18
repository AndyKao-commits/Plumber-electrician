import { WorkIcon } from '@/components/WorkIcon'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useUser } from '@/hooks/useUser'
import { isFormalMode } from '@/lib/dataMode'
import { toUserMessage } from '@/lib/errors'
import { localDb } from '@/lib/localDb'
import { beginOnlineOperation } from '@/lib/onlineOperation'
import { reverseGeocode } from '@/lib/reverseGeocode'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { formatTaipei } from '@/lib/time'

type Phase = 'locating' | 'saving' | 'done' | 'error'

type Result = {
  recordedAt: string
  latitude: number
  longitude: number
  label: string
  address: string | null
}

function readGps(): Promise<GeolocationPosition> {
  if (!navigator.geolocation) {
    return Promise.reject(new Error('此裝置不支援定位'))
  }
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
    if (code === 1) return '請允許位置權限後再試'
    if (code === 2) return '目前讀不到位置，請到空曠處再試'
    if (code === 3) return '定位逾時，請再試一次'
  }
  return toUserMessage(err, '定位失敗，請再試一次')
}

export function LocationCheckinPage() {
  const { user } = useUser()
  const formal = isFormalMode()
  const userId = user?.id
  const organizationId = user?.organizationId
  const runId = useRef(0)
  const [phase, setPhase] = useState<Phase>('locating')
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    if (!user) return
    const myRun = ++runId.current
    let cancelled = false
    const connection = beginOnlineOperation()

    async function run() {
      setPhase('locating')
      setError(null)
      setResult(null)
      try {
        connection.assertConnected()
        const open = formal
          ? await supabaseRepos.getOpenAttendance(user!.id, connection.assertConnected)
          : localDb.getOpenAttendance(user!.id)
        if (cancelled || myRun !== runId.current) return
        if (!open) throw new Error('請先上班打卡，再紀錄施工地點')
        connection.assertConnected()
        const pos = await readGps()
        if (cancelled || myRun !== runId.current) return
        connection.assertConnected()
        setPhase('saving')
        const latitude = pos.coords.latitude
        const longitude = pos.coords.longitude
        let address: string | null = null
        let label = '目前位置（網站 GPS）'
        try {
          const geo = await reverseGeocode(latitude, longitude)
          address = geo?.address ?? null
          label = geo?.label || address || label
        } catch {
          /* address optional */
        }
        if (cancelled || myRun !== runId.current) return
        connection.assertConnected()
        const saved = formal
          ? await supabaseRepos.createLocationCheckin(user!, {
              label,
              address,
              latitude,
              longitude,
              source: 'web_gps',
              expectedAttendanceId: open.id,
              assertConnected: connection.assertConnected,
              recordedAt: new Date(pos.timestamp).toISOString(),
            })
          : (() => {
              const open = localDb.getOpenAttendance(user!.id)
              if (!open) throw new Error('請先上班打卡，再紀錄施工地點')
              const row = {
                id: crypto.randomUUID(),
                organizationId: user!.organizationId,
                userId: user!.id,
                recordedAt: new Date().toISOString(),
                source: 'web_gps' as const,
                siteId: null,
                label,
                address,
                latitude,
                longitude,
                note: null,
                attendanceId: open?.id ?? null,
              }
              localDb.saveLocationCheckin(row)
              return row
            })()
        if (cancelled || myRun !== runId.current) return
        setResult({
          recordedAt: saved.recordedAt,
          latitude,
          longitude,
          label: saved.label || label,
          address: saved.address ?? address,
        })
        setPhase('done')
      } catch (err) {
        if (cancelled || myRun !== runId.current) return
        setError(geoErrorMessage(err))
        setPhase('error')
      } finally {
        connection.dispose()
      }
    }

    void run()
    return () => {
      cancelled = true
      connection.dispose()
    }
  // Profile refreshes must not start a second location write for the same identity.
  }, [userId, organizationId, formal, nonce])

  if (!user) return <div className="empty">請先登入</div>

  return (
    <div className="stack fade-up workspace-detail mock-workspace mock-location">
      <div className="mock-location-visual"><span><WorkIcon name="pin" /></span><strong>{phase === "done" ? "已紀錄定位" : phase === "error" ? "定位尚未完成" : "GPS 定位中"}</strong></div>
      <div className="mock-page-title"><h1><WorkIcon name="pin" /> 紀錄地點</h1></div>

      <section className="panel stack">
        {phase === 'locating' ? (
          <>
            <h2 style={{ margin: 0 }}>定位中…</h2>
            <p className="muted" style={{ margin: 0 }}>
              請允許瀏覽器使用位置。
            </p>
          </>
        ) : null}

        {phase === 'saving' ? (
          <>
            <h2 style={{ margin: 0 }}>寫入中…</h2>
            <p className="muted" style={{ margin: 0 }}>
              正在查地址並儲存地點紀錄。
            </p>
          </>
        ) : null}

        {phase === 'done' && result ? (
          <>
            <div className="badge ok">完成</div>
            <h2 style={{ margin: 0 }}>地點紀錄完成</h2>
            <p style={{ margin: 0 }}>
              <WorkIcon name="clock" /> 紀錄時間：{formatTaipei(result.recordedAt, 'yyyy/MM/dd HH:mm')}
            </p>
            <p style={{ margin: 0 }}>
              <WorkIcon name="pin" /> 地址：{result.address?.trim() || result.label}
            </p>
            {!result.address ? (
              <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
                暫無法解析地址，已存座標：{result.latitude.toFixed(5)},{' '}
                {result.longitude.toFixed(5)}
              </p>
            ) : null}
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <Link className="btn btn-steel" to="/">
                回首頁
              </Link>
              <Link className="btn btn-ghost" to="/attendance">
                看出勤時間軸
              </Link>
            </div>
          </>
        ) : null}

        {phase === 'error' ? (
          <>
            <h2 style={{ margin: 0 }}>無法完成紀錄</h2>
            <p style={{ color: 'var(--danger)', margin: 0 }}>{error}</p>
            <button
              type="button"
              className="btn btn-steel"
              onClick={() => setNonce((n) => n + 1)}
            >
              再試一次
            </button>
          </>
        ) : null}
      </section>
    </div>
  )
}
