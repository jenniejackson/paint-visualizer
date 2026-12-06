import { useEffect, useMemo, useState } from 'react'
import { nearestColors, type Catalog, type CatalogColor } from '../catalog/catalog'
import { describeDeltaE } from '../color/deltaE'
import { parseHex, rgbToHex, rgbToLab } from '../color/lab'
import { IconEyedropper } from '../ui/icons'
import { TAP, MOUSE } from '../ui/pointer'

interface Props {
  catalog: Catalog
  hex: string
  onHex: (hex: string) => void
  picking: boolean
  canPick: boolean
  onPick: () => void
  includeRetired: boolean
  onSelect: (c: CatalogColor) => void
}

export function MatchTab({ catalog, hex, onHex, picking, canPick, onPick, includeRetired, onSelect }: Props) {
  const [text, setText] = useState(hex)
  useEffect(() => setText(hex), [hex])
  const rgb = parseHex(text)
  const valid = rgb !== null
  const normalized = rgb ? rgbToHex(rgb) : null
  const matches = useMemo(
    () => (normalized ? nearestColors(catalog, rgbToLab(parseHex(normalized)!), 5, includeRetired) : []),
    [catalog, normalized, includeRetired],
  )

  return (
    <div className="match">
      <p className="match-intro">Type a hex color or pick one from your photo to find the closest Behr paints.</p>
      <div className="match-input">
        <span className="match-swatch" style={{ background: normalized ?? 'transparent' }} aria-hidden="true" />
        <input
          className="input hex-input"
          aria-label="Hex color"
          aria-invalid={text.length > 0 && !valid}
          placeholder="#C4C0BB"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={7}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            const parsed = parseHex(e.target.value)
            if (parsed) onHex(rgbToHex(parsed))
          }}
        />
        <button type="button" className={picking ? 'btn btn-primary' : 'btn'} onClick={onPick} disabled={!canPick} aria-pressed={picking}>
          <IconEyedropper /> {picking ? `${TAP} the photo` : 'Pick from photo'}
        </button>
      </div>
      {text.length > 0 && !valid && <p className="field-error" role="status">Enter 6 hex digits, like #C4C0BB.</p>}
      {picking && <p className="hint">{TAP} the spot on the photo you want to match. It averages a small area so grain doesn't throw it off. {MOUSE ? 'Scroll' : 'Pinch'} to zoom in first for small areas.</p>}

      {matches.length > 0 && (
        <ol className="matches" aria-label="Closest Behr colors">
          {matches.map((m) => (
            <li key={m.color.code}>
              <button type="button" className="match-row" onClick={() => onSelect(m.color)}>
                <span className="match-pair" aria-hidden="true">
                  <span style={{ background: normalized! }} />
                  <span style={{ background: m.color.hex }} />
                </span>
                <span className="match-text">
                  <span className="match-name">{m.color.name}</span>
                  <span className="match-meta">{m.color.code}, LRV {m.color.lrv}{m.color.retired ? ', retired' : ''}</span>
                </span>
                <span className={`closeness d${Math.min(4, Math.floor(m.deltaE / 1.5))}`}>
                  <span className="closeness-label">{describeDeltaE(m.deltaE)}</span>
                  <span className="closeness-de">ΔE {m.deltaE.toFixed(1)}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {matches.length > 0 && (
        <p className="hint">ΔE (CIEDE2000) measures how different two colors look. Under 1 is invisible, under 2 shows only side by side, over 5 is a different color.</p>
      )}
    </div>
  )
}
