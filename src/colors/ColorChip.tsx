/**
 * A paint chip: the colour on top, its name and code on a label band below,
 * like the physical card. Names are always shown next to swatches.
 */
import type { CatalogColor } from '../catalog/catalog'

interface Props {
  color: CatalogColor
  onSelect: (c: CatalogColor) => void
  selected?: boolean
  favorite?: boolean
  /** Describe the colour relative to its family ("Warmer, leans green") rather than its own temperature. */
  showLean?: boolean
}

const LEAN_TEMP = { warmer: 'warm', middle: 'neutral', cooler: 'cool' } as const

/** Compact card wording: "Warm, yellow" / "Cool blue" / "No undertone", or "Warmer, leans green" within a family. */
function shortUndertone(color: CatalogColor, showLean?: boolean): string {
  if (showLean && color.lean) {
    const l = color.lean
    return l.lean === 'middle' ? `Classic ${color.family.toLowerCase()}` : l.label.replace(/^(\w+) \w+, /, '$1, ')
  }
  const u = color.undertone
  if (!u.hue) return 'No undertone'
  const text = u.strength === 'strong' ? u.label : `${u.temperature[0].toUpperCase()}${u.temperature.slice(1)}, ${u.hue}`
  return text.replace('-', '\u2011') // non-breaking hyphen: keep "blue-green" on one line
}

export function ColorChip({ color, onSelect, selected, favorite, showLean }: Props) {
  const temp = showLean && color.lean ? LEAN_TEMP[color.lean.lean] : color.undertone.temperature
  return (
    <li className="chip-cell">
      <button
        type="button"
        className={selected ? 'chip selected' : 'chip'}
        onClick={() => onSelect(color)}
        aria-pressed={selected}
        aria-label={`${color.name}, ${color.code}, ${showLean && color.lean ? color.lean.label : color.undertone.label}${color.retired ? ', retired' : ''}${favorite ? ', favorite' : ''}`}
      >
        <span className="chip-swatch" style={{ background: color.hex }}>
          {favorite && <span className="chip-fav" aria-hidden="true">★</span>}
        </span>
        <span className="chip-label">
          <span className="chip-name">{color.name}</span>
          <span className="chip-code">
            {color.code}
            {color.retired && <span className="chip-retired"> retired</span>}
          </span>
          <span className="chip-undertone" aria-hidden="true">
            <span className={`temp-dot ${temp}`} />
            {shortUndertone(color, showLean)}
          </span>
        </span>
      </button>
    </li>
  )
}

export function ChipGrid({ colors, onSelect, favorites, selectedCode, label, showLean }: {
  showLean?: boolean
  colors: CatalogColor[]
  onSelect: (c: CatalogColor) => void
  favorites: Set<string>
  selectedCode?: string
  label: string
}) {
  return (
    <ul className="chip-grid" aria-label={label}>
      {colors.map((c) => (
        <ColorChip key={c.code} color={c} onSelect={onSelect} favorite={favorites.has(c.code)} selected={c.code === selectedCode} showLean={showLean} />
      ))}
    </ul>
  )
}
