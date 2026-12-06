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
}

export function ColorChip({ color, onSelect, selected, favorite }: Props) {
  return (
    <li className="chip-cell">
      <button
        type="button"
        className={selected ? 'chip selected' : 'chip'}
        onClick={() => onSelect(color)}
        aria-pressed={selected}
        aria-label={`${color.name}, ${color.code}${color.retired ? ', retired' : ''}${favorite ? ', favorite' : ''}`}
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
        </span>
      </button>
    </li>
  )
}

export function ChipGrid({ colors, onSelect, favorites, selectedCode, label }: {
  colors: CatalogColor[]
  onSelect: (c: CatalogColor) => void
  favorites: Set<string>
  selectedCode?: string
  label: string
}) {
  return (
    <ul className="chip-grid" aria-label={label}>
      {colors.map((c) => (
        <ColorChip key={c.code} color={c} onSelect={onSelect} favorite={favorites.has(c.code)} selected={c.code === selectedCode} />
      ))}
    </ul>
  )
}
