import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import coverDefault from '@/assets/workspace-construction.webp'
import { WorkIcon } from './WorkIcon'
import { useQueryClient } from '@tanstack/react-query'
import { PERSONAL_COVER_MAX_BYTES } from '@/domain/workspaceStorage'
import { personalCoverKey, usePersonalCover } from '@/hooks/useWorkspaceStorage'
import { savePersonalCover } from '@/lib/workspaceStorage'
import { toUserMessage } from '@/lib/errors'

const MAX_BYTES = PERSONAL_COVER_MAX_BYTES
const WIDTH = 1200
const HEIGHT = 380

function coverKey(account: string) {
  return `engineering-preview-cover-v4:${account}`
}
function readCover(account: string) {
  try {
    const value = localStorage.getItem(coverKey(account))
    return value?.startsWith('data:image/jpeg;base64,') ? value : null
  } catch { return null }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('無法讀取此圖片，請選擇 JPG、PNG 或 WebP。'))
    image.src = src
  })
}

function renderCrop(canvas: HTMLCanvasElement, image: HTMLImageElement, zoom: number, x: number, y: number) {
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('此瀏覽器無法處理圖片。')
  const ratio = WIDTH / HEIGHT
  const sw = Math.min(image.naturalWidth, image.naturalHeight * ratio) / zoom
  const sh = sw / ratio
  ctx.fillStyle = '#1b3a4b'
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  ctx.drawImage(image, (image.naturalWidth - sw) * x / 100, (image.naturalHeight - sh) * y / 100, sw, sh, 0, 0, WIDTH, HEIGHT)
}
function compress(canvas: HTMLCanvasElement) {
  for (let quality = .9; quality >= .19; quality -= .08) {
    const data = canvas.toDataURL('image/jpeg', quality)
    const bytes = Math.ceil(data.split(',')[1].length * 3 / 4)
    if (bytes <= MAX_BYTES) return data
  }
  throw new Error('圖片無法壓縮到 200 KB 以內，請選擇其他圖片。')
}

/** Formal mode stores a single private account cover in Storage. Demo preferences stay local. */
export function WorkspaceCover({ account, editable, formalUserId, children }: { account: string; editable: boolean; formalUserId?: string; children: ReactNode }) {
  const queryClient=useQueryClient()
  const cloud=usePersonalCover(formalUserId)
  const [localCover, setLocalCover] = useState<string | null>(() => editable && !formalUserId ? readCover(account) : null)
  const cover=formalUserId ? cloud.data ?? null : localCover
  const [saving,setSaving]=useState(false)
  const savingLock=useRef(false)
  const [sourceImage, setSourceImage] = useState<HTMLImageElement | null>(null)
  const [zoom, setZoom] = useState(1)
  const [x, setX] = useState(50)
  const [y, setY] = useState(50)
  const [resetDraft, setResetDraft] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const gallery = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const request = useRef(0)

  useEffect(() => {
    if (!sourceImage || !canvas.current) return
    try { renderCrop(canvas.current, sourceImage, zoom, x, y) }
    catch (cause) { setError(cause instanceof Error ? cause.message : '無法裁切照片') }
  }, [sourceImage, zoom, x, y])

  function resetEditor() {
    request.current += 1
    setSourceImage(null)
    setZoom(1); setX(50); setY(50)
    setResetDraft(false); setError(''); setLoading(false)
    if (gallery.current) gallery.current.value = ''
    if (camera.current) camera.current.value = ''
  }

  function showEditor() {
    resetEditor()
    dialog.current?.showModal()
  }

  async function chooseFile(file?: File) {
    if (!file) return
    const operation = ++request.current
    setError(''); setLoading(true)
    try {
      if (file.size > 25_000_000) throw new Error('請選擇 25 MB 以內的圖片。')
      if (file.type && !file.type.startsWith('image/')) throw new Error('請選擇圖片檔案。')
      const objectUrl = URL.createObjectURL(file)
      let image: HTMLImageElement
      try { image = await loadImage(objectUrl) } finally { URL.revokeObjectURL(objectUrl) }
      if (operation !== request.current) return
      if (image.naturalWidth * image.naturalHeight > 70_000_000) throw new Error('圖片像素過大，請選擇較小的圖片。')
      setSourceImage(image)
      setZoom(1); setX(50); setY(50)
      setResetDraft(false)
    } catch (cause) {
      if (operation === request.current) setError(cause instanceof Error ? cause.message : '無法讀取圖片。')
    } finally {
      if (operation === request.current) setLoading(false)
      if (gallery.current) gallery.current.value = ''
      if (camera.current) camera.current.value = ''
    }
  }

  async function save() {
    if (savingLock.current || loading || (formalUserId && (cloud.isLoading || cloud.isError))) return
    savingLock.current=true
    setSaving(true)
    setError('')
    try {
      let next = resetDraft ? null : cover
      if (sourceImage && canvas.current && !resetDraft) {
        renderCrop(canvas.current, sourceImage, zoom, x, y)
        next = compress(canvas.current)
      }
      if(formalUserId) {
        await savePersonalCover(formalUserId,next)
        await queryClient.cancelQueries({queryKey:personalCoverKey(formalUserId),exact:true})
        queryClient.setQueryData(personalCoverKey(formalUserId),next)
      } else {
        if (next) localStorage.setItem(coverKey(account), next)
        else localStorage.removeItem(coverKey(account))
        setLocalCover(next)
      }
      setStatus(next ? '首頁背景已更新' : '已還原預設背景')
      dialog.current?.close()
    } catch (cause) {
      setError(toUserMessage(cause, '無法儲存背景，請重新讀取後再試。'))
    } finally {
      savingLock.current=false
      setSaving(false)
    }
  }

  const surface = cover ? ({ '--workspace-cover-image': `url("${cover}")` } as CSSProperties) : undefined

  return <>
    <section className={`workspace-welcome${editable ? ' is-editable' : ''}`} style={surface}>
      {children}
      {editable && <button className="workspace-cover-edit" type="button" aria-label="更換首頁背景" onClick={showEditor}><WorkIcon name="camera" /></button>}
    </section>
    {editable && <><span className="sr-only" role="status">{status}</span>
      <dialog className="workspace-cover-sheet" ref={dialog} aria-labelledby="workspace-cover-heading" onClose={resetEditor} onCancel={e=>{if(savingLock.current)e.preventDefault()}}>
        <div className="workspace-cover-sheet-head"><span className="mock-sheet-handle" aria-hidden="true" /><div className="row between"><h2 id="workspace-cover-heading">首頁背景</h2><button className="workspace-sheet-close" disabled={saving} onClick={() => dialog.current?.close()} type="button" aria-label="關閉背景設定"><WorkIcon name="close" /></button></div></div>
        {formalUserId && cloud.isLoading && <p role="status" className="muted">讀取個人背景中…</p>}
        {formalUserId && cloud.isError && <p role="alert" className="workspace-cover-error">無法確認目前背景。<button type="button" className="btn btn-ghost" disabled={cloud.isFetching} onClick={()=>void cloud.refetch()}>重新讀取</button></p>}
        <div className="workspace-cover-preview">
          {sourceImage && !resetDraft ? <canvas ref={canvas} aria-label="圖片裁切預覽" /> : <img src={resetDraft ? coverDefault : cover ?? coverDefault} alt="" />}
          <span className="workspace-cover-preview-text">首頁背景預覽</span>
        </div>
        <div className="workspace-cover-pick">
          <button type="button" className="btn btn-ghost" disabled={loading || saving} onClick={() => gallery.current?.click()}><WorkIcon name="image" /> 從相簿選擇</button>
          <button type="button" className="btn btn-ghost" disabled={loading || saving} onClick={() => camera.current?.click()}><WorkIcon name="camera" /> 拍照</button>
          <input type="file" ref={gallery} accept="image/*" hidden aria-label="選擇背景圖片" onChange={e => void chooseFile(e.target.files?.[0])} />
          <input type="file" ref={camera} accept="image/*" capture="environment" hidden aria-label="拍攝背景圖片" onChange={e => void chooseFile(e.target.files?.[0])} />
        </div>
        {sourceImage && !resetDraft && <div className="workspace-cover-crop">
          <label>縮放 <output>{zoom.toFixed(1)}×</output><input aria-label="圖片縮放" type="range" disabled={saving} min="1" max="2.5" step=".1" value={zoom} onChange={e=>setZoom(Number(e.target.value))} /></label>
          <label>水平位置<input aria-label="水平位置" type="range" disabled={saving} min="0" max="100" value={x} onChange={e=>setX(Number(e.target.value))} /></label>
          <label>垂直位置<input aria-label="垂直位置" type="range" disabled={saving} min="0" max="100" value={y} onChange={e=>setY(Number(e.target.value))} /></label>
        </div>}
        {loading && <p role="status" className="muted">正在讀取圖片…</p>}
        {error && <p role="alert" className="workspace-cover-error">{error}</p>}
        <button type="button" className="workspace-cover-reset" disabled={saving} onClick={()=>{request.current++;setLoading(false);setSourceImage(null);setResetDraft(true);setError('')}}><WorkIcon name="restore" /> 還原預設背景</button>
        <p className="muted workspace-cover-note">{formalUserId ? '僅你的帳號可讀取；其他裝置使用相同帳號登入即可同步。每個帳號最多一張、200 KB 以內。' : '僅儲存在此瀏覽器的示範帳號，儲存時會自動壓縮至 200 KB 以內。'}</p>
        <div className="grid-2"><button type="button" className="btn btn-ghost" disabled={saving} onClick={()=>dialog.current?.close()}>取消</button><button type="button" className="btn btn-primary" disabled={loading || saving || Boolean(formalUserId && (cloud.isLoading || cloud.isError)) || (!sourceImage && !resetDraft)} onClick={()=>void save()}><WorkIcon name="check" /> {saving ? "儲存中…" : "儲存背景"}</button></div>
      </dialog></>}
  </>
}
