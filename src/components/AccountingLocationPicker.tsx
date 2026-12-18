import { useId } from 'react'
import type { SiteProject } from '@/domain/types'
import type { TemporaryLocation } from '@/hooks/useTemporaryLocations'

export function AccountingLocationPicker({
  sites,
  temporaryLocations,
  value,
  onChange,
  newLocationName,
  onNewLocationNameChange,
  disabled = false,
}: {
  sites: SiteProject[]
  temporaryLocations: TemporaryLocation[]
  value: string
  onChange: (value: string) => void
  newLocationName: string
  onNewLocationNameChange: (value: string) => void
  disabled?: boolean
}) {
  const creatingNew = value === 'new'
  const locationId = useId()
  const newLocationId = useId()

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="field">
        <label htmlFor={locationId}>工地／地點</label>
        <select
          id={locationId}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
        >
          <option value="">未指定地點</option>
          {sites.length > 0 ? (
            <optgroup label="已登記工地">
              {sites.map((site) => (
                <option key={site.id} value={`site:${site.id}`}>
                  {site.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          {temporaryLocations.length > 0 ? (
            <optgroup label="暫存地點">
              {temporaryLocations.map((location) => (
                <option key={location.id} value={`temp:${location.id}`}>
                  {location.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          <option value="new">＋ 其他地點／尚未建立工地</option>
        </select>
      </div>

      {creatingNew ? (
        <div className="field">
          <label htmlFor={newLocationId}>地點名稱</label>
          <input
            id={newLocationId}
            value={newLocationName}
            onChange={(e) => onNewLocationNameChange(e.target.value)}
            placeholder="例如：板橋文化路林宅"
            disabled={disabled}
            required
          />
          <p className="muted" style={{ margin: 0, fontSize: '0.82rem' }}>
            送出後會先建立成暫存地點，之後可在正式工地內合併。
          </p>
        </div>
      ) : null}
    </div>
  )
}
