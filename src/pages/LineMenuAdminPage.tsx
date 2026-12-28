import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { RefinedTitle } from '@/components/RefinedPage'
import { usePlatformOperator } from '@/hooks/usePlatformOperator'
import { useUser } from '@/hooks/useUser'
import { beginOnlineOperation } from '@/lib/onlineOperation'
import { supabase } from '@/lib/supabase'

export function LineMenuAdminPage() {
  const { user } = useUser()
  const platformOperator = usePlatformOperator(user)
  const [lineRichMenuKind, setLineRichMenuKind] = useState<'visitor' | 'staff'>('staff')
  const [lineRichMenuImage, setLineRichMenuImage] = useState<File | null>(null)
  const [lineRichMenuBusy, setLineRichMenuBusy] = useState(false)
  const lineRichMenuLock = useRef(false)
  const [lineRichMenuResult, setLineRichMenuResult] = useState<string | null>(null)
  const [lineRichMenuError, setLineRichMenuError] = useState<string | null>(null)

  async function createLineRichMenu() {
    if (lineRichMenuLock.current) return
    if (!supabase) {
      setLineRichMenuError('尚未設定 Supabase')
      return
    }
    if (!lineRichMenuImage) {
      setLineRichMenuError('請先選擇圖文選單圖片')
      return
    }
    if (!['image/png', 'image/jpeg'].includes(lineRichMenuImage.type)) {
      setLineRichMenuError('圖片必須是 PNG 或 JPEG')
      return
    }
    if (lineRichMenuImage.size > 1024 * 1024) {
      setLineRichMenuError('圖片需小於等於 1 MB')
      return
    }

    const expected =
      lineRichMenuKind === 'visitor'
        ? { width: 2500, height: 843 }
        : { width: 2500, height: 1686 }

    const connection = beginOnlineOperation()
    lineRichMenuLock.current = true
    setLineRichMenuBusy(true)
    setLineRichMenuError(null)
    setLineRichMenuResult(null)
    try {
    connection.assertConnected()
    const dimensions = await new Promise<{ width: number; height: number }>((resolve, reject) => {
      const url = URL.createObjectURL(lineRichMenuImage)
      const image = new Image()
      image.onload = () => {
        resolve({ width: image.naturalWidth, height: image.naturalHeight })
        URL.revokeObjectURL(url)
      }
      image.onerror = () => {
        URL.revokeObjectURL(url)
        reject(new Error('無法讀取圖片尺寸'))
      }
      image.src = url
    }).catch((error) => {
      setLineRichMenuError(error instanceof Error ? error.message : '無法讀取圖片')
      return null
    })
    if (!dimensions) return
    if (dimensions.width !== expected.width || dimensions.height !== expected.height) {
      setLineRichMenuError(
        `圖片尺寸必須是 ${expected.width}×${expected.height}，目前是 ${dimensions.width}×${dimensions.height}`,
      )
      return
    }

    try {
      const form = new FormData()
      form.append('kind', lineRichMenuKind)
      form.append('image', lineRichMenuImage)

      connection.assertConnected()
      const { data, error } = await supabase.functions.invoke('line-rich-menu-admin', {
        body: form,
      })

      if (error) {
        let message = error.message || '建立 LINE 圖文選單失敗'
        const context = (error as { context?: Response }).context
        if (context && typeof context.json === 'function') {
          try {
            const payload = (await context.json()) as { error?: string; detail?: string }
            message = payload.error || payload.detail || message
          } catch {
            // keep fallback message
          }
        }
        throw new Error(message)
      }

      const result = data as {
        richMenuId?: string
        message?: string
        linkedUsers?: { attempted?: number; linked?: number }
      } | null
      if (!result?.richMenuId) throw new Error('LINE 未回傳 richMenuId')

      const lines = [
        result.message || 'LINE 圖文選單已建立',
        `Rich Menu ID：${result.richMenuId}`,
      ]
      if (result.linkedUsers?.attempted) {
        lines.push(
          `已綁定人員同步：${result.linkedUsers.linked ?? 0}/${result.linkedUsers.attempted}`,
        )
      }
      setLineRichMenuResult(lines.join('\n'))
    } catch (error) {
      setLineRichMenuError(
        error instanceof Error ? error.message : '建立 LINE 圖文選單失敗',
      )
    }
    } catch (error) {
      setLineRichMenuError(error instanceof Error ? error.message : '目前無法完成操作')
    } finally {
      connection.dispose()
      lineRichMenuLock.current = false
      setLineRichMenuBusy(false)
    }
  }

  async function synchronizeLineWorkMenu() {
    if (!supabase || lineRichMenuLock.current) return
    if (!window.confirm('將所有已綁定且有效的團隊成員同步到現有工作選單，並移除舊管理員選單。確定？')) return
    const connection = beginOnlineOperation()
    lineRichMenuLock.current = true
    setLineRichMenuBusy(true)
    setLineRichMenuError(null)
    setLineRichMenuResult(null)
    try {
      const form = new FormData()
      form.append('action', 'sync_existing')
      connection.assertConnected()
      const {data,error} = await supabase.functions.invoke('line-rich-menu-admin',{body:form})
      connection.assertConnected()
      if (error) {
        const details = await (error as {context?:Response}).context?.json().catch(()=>null)
        throw new Error(details?.error || error.message || '同步失敗')
      }
      if (!data?.ok || !data?.richMenuId) throw new Error('同步結果尚未確認')
      setLineRichMenuResult(`全體成員同步：${data.linkedUsers.linked}/${data.linkedUsers.attempted}；已移除 ${data.retired} 張舊管理員選單。`)
    } catch (error) {
      setLineRichMenuError(error instanceof Error ? error.message : '同步結果尚未確認')
    } finally {
      connection.dispose()
      lineRichMenuLock.current = false
      setLineRichMenuBusy(false)
    }
  }

  if (platformOperator.loading) return <p role="status">正在確認平台管理權限…</p>
  if (!platformOperator.allowed) return <section className="panel stack auth-state-panel" role="alert">
    <h1>目前無法使用此功能</h1>
    <p>LINE 共用選單由平台管理者維護。</p>
    <Link to="/more">返回更多</Link>
  </section>

  return <div className="stack workspace-detail">
    <RefinedTitle title="LINE 圖文選單管理" />
    <section className="panel stack">
        <div>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            團隊老闆、管理員及師傅使用同一套工作選單。
            系統會自動儲存 Rich Menu ID；內部選單建立後會同步目前已綁定的人員。
            訪客選單建立成功後會自動設為 LINE 全體預設，已綁定內部人員不受影響。
          </p>
        </div>

        <button className="btn btn-primary" type="button" disabled={lineRichMenuBusy} onClick={()=>void synchronizeLineWorkMenu()}>同步全體工作選單</button>

        <div className="field">
          <label htmlFor="line-rich-menu-kind">選單類型</label>
          <select
            id="line-rich-menu-kind"
            disabled={lineRichMenuBusy}
            value={lineRichMenuKind}
            onChange={(event) => {
              setLineRichMenuKind(
                event.target.value as 'visitor' | 'staff',
              )
              setLineRichMenuImage(null)
              setLineRichMenuResult(null)
              setLineRichMenuError(null)
            }}
          >
            <option value="visitor">訪客（三格）</option>
            <option value="staff">全體成員共用工作選單</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="line-rich-menu-image">圖文選單圖片</label>
          <input
            key={lineRichMenuKind}
            id="line-rich-menu-image"
            disabled={lineRichMenuBusy}
            type="file"
            accept="image/png,image/jpeg"
            onChange={(event) => {
              setLineRichMenuImage(event.target.files?.[0] ?? null)
              setLineRichMenuResult(null)
              setLineRichMenuError(null)
            }}
          />
          <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
            {lineRichMenuKind === 'visitor'
              ? '訪客版：2500×843，PNG/JPEG，1 MB 以下'
              : '內部版：2500×1686，PNG/JPEG，1 MB 以下'}
          </p>
          {lineRichMenuImage ? (
            <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
              已選擇：{lineRichMenuImage.name} ·{' '}
              {(lineRichMenuImage.size / 1024).toFixed(0)} KB
            </p>
          ) : null}
        </div>

        <button
          type="button"
          className="btn btn-steel"
          disabled={!lineRichMenuImage || lineRichMenuBusy}
          onClick={() => void createLineRichMenu()}
        >
          {lineRichMenuBusy ? '建立中…' : '建立這張 LINE 選單'}
        </button>

        {lineRichMenuError ? (
          <p style={{ color: 'var(--danger)', margin: 0 }}>{lineRichMenuError}</p>
        ) : null}
        {lineRichMenuResult ? (
          <pre
            style={{
              margin: 0,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-all',
              fontFamily: 'inherit',
            }}
          >
            {lineRichMenuResult}
          </pre>
        ) : null}
    </section>
  </div>
}
