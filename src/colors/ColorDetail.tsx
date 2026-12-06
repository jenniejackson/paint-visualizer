import { useMemo } from 'react'
import type { Catalog, CatalogColor } from '../catalog/catalog'
import { IconBack, IconStar } from '../ui/icons'
import { FitBadge } from '../harmony/FitBadge'
import type { Fit } from '../harmony/palettes'

/**
 * Neighbouring Behr colours for the "strip": lighter and darker colours of a
 * similar hue and colourfulness, in even lightness steps, like a paint card.
 */
export function stripFor(catalog: Catalog, color: CatalogColor, size = 7, step = 6): CatalogColor[] {
  const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))
  const neutral = color.chroma < 6
  const pool = catalog.colors.filter((c) => {
    if (c === color || c.retired) return false
    if (neutral) return c.chroma < 7 && Math.abs(c.chroma - color.chroma) < 2.5 && (color.chroma < 1.5 || hueGap(c.hue, color.hue) < 30)
    return hueGap(c.hue, color.hue) < 8 && Math.abs(c.chroma - color.chroma) < Math.max(5, color.chroma * 0.3)
  })
  /** How far a candidate is from the ideal step at lightness L (hue/chroma drift weighs in). */
  const cost = (c: CatalogColor, L: number) =>
    Math.abs(c.lab.L - L) + 0.3 * Math.abs(c.chroma - color.chroma) + (neutral ? 0 : 0.15 * hueGap(c.hue, color.hue))
  const walk = (dir: 1 | -1) => {
    const out: CatalogColor[] = []
    for (let k = 1; k < size; k++) {
      const L = color.lab.L + dir * k * step
      if (L < 8 || L > 98) break
      let best: CatalogColor | null = null
      for (const c of pool) {
        if (Math.abs(c.lab.L - L) > step / 2 || out.includes(c)) continue
        if (!best || cost(c, L) < cost(best, L)) best = c
      }
      if (best) out.push(best)
    }
    return out
  }
  const lighter = walk(1)
  const darker = walk(-1)
  const half = Math.floor((size - 1) / 2)
  const nLight = Math.min(lighter.length, Math.max(half, size - 1 - darker.length))
  const nDark = Math.min(darker.length, size - 1 - nLight)
  return [...lighter.slice(0, nLight).reverse(), color, ...darker.slice(0, nDark)]
}

interface Props {
  catalog: Catalog
  color: CatalogColor
  favorite: boolean
  onToggleFavorite: () => void
  onSelect: (c: CatalogColor) => void
  onFindSimilar: () => void
  onBack: () => void
  /** "Works with your room?" (null when the room's fixed colours aren't known). */
  fit?: Fit | null
  /** Primary action when choosing a colour for a surface. */
  use?: { label: string; current: boolean; onUse: () => void }
}

export function ColorDetail({ catalog, color, favorite, onToggleFavorite, onSelect, onFindSimilar, onBack, fit, use }: Props) {
  const strip = useMemo(() => stripFor(catalog, color), [catalog, color])
  return (
    <article className="detail" aria-label={`${color.name} ${color.code}`}>
      <button type="button" className="link-btn detail-back" onClick={onBack}><IconBack width={18} height={18} /> All colors</button>
      <div className="detail-body">
        <ol className="strip" aria-label="Lighter and darker Behr colors">
          {strip.map((c) => (
            <li key={c.code}>
              <button
                type="button"
                className={c === color ? 'strip-step current' : 'strip-step'}
                style={{ background: c.hex, color: c.lab.L > 60 ? '#1f2123' : '#ffffff' }}
                aria-current={c === color ? 'true' : undefined}
                aria-label={`${c.name}, ${c.code}`}
                onClick={() => onSelect(c)}
              >
                <span className="strip-name">{c.name}</span>
                <span className="strip-code">{c.code}</span>
              </button>
            </li>
          ))}
        </ol>
        <div className="detail-info">
          <h3 className="detail-name">{color.name}</h3>
          <p className="detail-code">{color.code}</p>
          <dl className="facts">
            <div><dt>LRV</dt><dd>{color.lrv}{color.lrvEst && <abbr title="Estimated from the color's hex value"> est.</abbr>}</dd></div>
            <div><dt>Hex</dt><dd>{color.hex.toUpperCase()}</dd></div>
            <div className="wide"><dt>Undertone</dt><dd><span className={`temp-dot ${color.undertone.temperature}`} aria-hidden="true" />{color.undertone.label}</dd></div>
            {color.lean && (
              <div className="wide"><dt>Among {color.family.toLowerCase()}s</dt><dd><span className={`temp-dot ${color.lean.lean === 'warmer' ? 'warm' : color.lean.lean === 'cooler' ? 'cool' : 'neutral'}`} aria-hidden="true" />{color.lean.label}</dd></div>
            )}
            <div><dt>Family</dt><dd>{color.family}</dd></div>
            {color.collection && <div><dt>Collection</dt><dd>{color.collection}</dd></div>}
          </dl>
          {fit && <FitBadge fit={fit} />}
          {color.retired && <p className="retired-note">Retired from Behr's chip display. Stores may still be able to mix it by name or code.</p>}
          {use && (
            <button type="button" className="btn btn-primary use-color" disabled={use.current} onClick={use.onUse}>{use.label}</button>
          )}
          <div className="detail-actions">
            <button type="button" className={favorite ? 'btn fav on' : 'btn fav'} aria-pressed={favorite} onClick={onToggleFavorite}>
              <IconStar filled={favorite} /> {favorite ? 'Favorite' : 'Add to favorites'}
            </button>
            <button type="button" className="btn" onClick={onFindSimilar}>Find similar</button>
          </div>
        </div>
      </div>
    </article>
  )
}
