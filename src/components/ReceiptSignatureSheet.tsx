import { useEffect, useRef, useState } from 'react'

function canvasToPngFile(canvas: HTMLCanvasElement): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('無法建立簽名圖片'))
        return
      }
      resolve(
        new File(
          [blob],
          `receipt-signature-${new Date().toISOString().replace(/[:.]/g, '-')}.png`,
          { type: 'image/png' },
        ),
      )
    }, 'image/png')
  })
}

export function ReceiptSignatureSheet({
  open,
  initialPreviewUrl,
  onCancel,
  onConfirm,
}: {
  open: boolean
  initialPreviewUrl?: string | null
  onCancel: () => void
  onConfirm: (file: File, previewUrl: string) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const drawingRef = useRef(false)
  const lastPointRef = useRef<{ x: number; y: number } | null>(null)
  const [hasInk, setHasInk] = useState(Boolean(initialPreviewUrl))
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return

    const scrollY = window.scrollY
    const html = document.documentElement
    const body = document.body
    const previous = {
      htmlOverflow: html.style.overflow,
      htmlOverscroll: html.style.overscrollBehavior,
      bodyOverflow: body.style.overflow,
      bodyPosition: body.style.position,
      bodyTop: body.style.top,
      bodyLeft: body.style.left,
      bodyRight: body.style.right,
      bodyWidth: body.style.width,
      bodyTouchAction: body.style.touchAction,
      bodyOverscroll: body.style.overscrollBehavior,
    }

    html.style.overflow = 'hidden'
    html.style.overscrollBehavior = 'none'
    body.style.overflow = 'hidden'
    body.style.position = 'fixed'
    body.style.top = `-${scrollY}px`
    body.style.left = '0'
    body.style.right = '0'
    body.style.width = '100%'
    body.style.touchAction = 'none'
    body.style.overscrollBehavior = 'none'

    const preventTouchMove = (event: TouchEvent) => {
      event.preventDefault()
    }
    document.addEventListener('touchmove', preventTouchMove, {
      passive: false,
      capture: true,
    })

    return () => {
      document.removeEventListener('touchmove', preventTouchMove, true)
      html.style.overflow = previous.htmlOverflow
      html.style.overscrollBehavior = previous.htmlOverscroll
      body.style.overflow = previous.bodyOverflow
      body.style.position = previous.bodyPosition
      body.style.top = previous.bodyTop
      body.style.left = previous.bodyLeft
      body.style.right = previous.bodyRight
      body.style.width = previous.bodyWidth
      body.style.touchAction = previous.bodyTouchAction
      body.style.overscrollBehavior = previous.bodyOverscroll
      window.scrollTo(0, scrollY)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const canvas = canvasRef.current
    if (!canvas) return

    const setup = () => {
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 2))
      canvas.width = Math.max(1, Math.round(rect.width * dpr))
      canvas.height = Math.max(1, Math.round(rect.height * dpr))
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.lineWidth = 3
      ctx.strokeStyle = '#172C3C'
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, rect.width, rect.height)

      if (initialPreviewUrl) {
        const image = new Image()
        image.onload = () => {
          ctx.drawImage(image, 0, 0, rect.width, rect.height)
          setHasInk(true)
        }
        image.src = initialPreviewUrl
      } else {
        setHasInk(false)
      }
    }

    const frame = requestAnimationFrame(setup)

    const onOrientationChange = () => {
      window.setTimeout(setup, 120)
    }
    window.addEventListener('orientationchange', onOrientationChange)

    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('orientationchange', onOrientationChange)
    }
  }, [open, initialPreviewUrl])

  if (!open) return null

  function pointFromEvent(event: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    }
  }

  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    event.preventDefault()
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.setPointerCapture(event.pointerId)
    drawingRef.current = true
    lastPointRef.current = pointFromEvent(event)
  }

  function onPointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    event.preventDefault()
    if (!drawingRef.current) return
    const canvas = canvasRef.current
    const current = pointFromEvent(event)
    const previous = lastPointRef.current
    if (!canvas || !current || !previous) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.beginPath()
    ctx.moveTo(previous.x, previous.y)
    ctx.lineTo(current.x, current.y)
    ctx.stroke()

    lastPointRef.current = current
    setHasInk(true)
  }

  function endStroke(event: React.PointerEvent<HTMLCanvasElement>) {
    event.preventDefault()
    const canvas = canvasRef.current
    if (canvas?.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId)
    }
    drawingRef.current = false
    lastPointRef.current = null
  }

  function clearSignature() {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.restore()
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, rect.width, rect.height)
    ctx.strokeStyle = '#172C3C'
    ctx.lineWidth = 3
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    setHasInk(false)
  }

  async function confirmSignature() {
    const canvas = canvasRef.current
    if (!canvas || !hasInk) return
    setSaving(true)
    try {
      const file = await canvasToPngFile(canvas)
      const previewUrl = URL.createObjectURL(file)
      onConfirm(file, previewUrl)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="signature-sheet" role="dialog" aria-modal="true" aria-label="簽收">
      <header className="signature-sheet-header">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          取消
        </button>
        <strong>簽收</strong>
        <button
          type="button"
          className="btn btn-steel"
          disabled={!hasInk || saving}
          onClick={() => void confirmSignature()}
        >
          {saving ? '儲存中…' : '確認'}
        </button>
      </header>

      <main className="signature-sheet-body">
        <div className="signature-sheet-copy">
          <strong>請在下方簽名</strong>
          <p className="muted" style={{ margin: 0 }}>
            確認後會回到收款表單，最後仍需按「送出待確認」。
          </p>
        </div>

        <div className="signature-canvas-wrap">
          <canvas
            ref={canvasRef}
            className="signature-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endStroke}
            onPointerCancel={endStroke}
            onPointerLeave={(event) => {
              if (drawingRef.current) endStroke(event)
            }}
          />
          <span className="signature-baseline" aria-hidden="true" />
        </div>

        <button
          type="button"
          className="btn btn-ghost signature-clear-btn"
          onClick={clearSignature}
        >
          清除重簽
        </button>
      </main>
    </div>
  )
}
