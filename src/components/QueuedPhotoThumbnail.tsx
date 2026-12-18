import { useEffect, useState } from 'react'
import { WorkIcon } from './WorkIcon'

/** A temporary object URL, never persisted or uploaded by the preview itself. */
export function QueuedPhotoThumbnail({ file, disabled, onRemove }: { file: File; disabled: boolean; onRemove: () => void }) {
  const [url, setUrl] = useState('')
  const [unreadable, setUnreadable] = useState(false)
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    setUnreadable(false)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])
  return <div className="queued-photo-thumb">
    {url && !unreadable ? <img src={url} alt={file.name} onError={()=>setUnreadable(true)} /> : <span className="queued-photo-fallback"><WorkIcon name="image" /><small>無法預覽</small></span>}
    <button type="button" disabled={disabled} aria-label={`移除 ${file.name}`} onClick={onRemove}><WorkIcon name="close" /></button>
    <small className="queued-photo-name" title={file.name}>{file.name}</small>
  </div>
}
