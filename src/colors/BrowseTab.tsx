import { useDeferredValue, useMemo, useState } from 'react'
import { DEFAULT_FILTERS, FAMILIES, filterColors, type Catalog, type CatalogColor, type Family, type Filters } from '../catalog/catalog'
import type { Lightness } from '../color/lrv'
import { isHueFamily, type Temperature } from '../color/undertone'
import { IconClose, IconSearch } from '../ui/icons'
import { ChipGrid } from './ColorChip'

const PAGE = 90
const BANDS: { id: Lightness; label: string; hint: string }[] = [
  { id: 'light', label: 'Light', hint: 'LRV 60 and up' },
  { id: 'medium', label: 'Medium', hint: 'LRV 30 to 59' },
  { id: 'dark', label: 'Dark', hint: 'LRV under 30' },
]
const TEMPS: { id: Temperature; label: string; hint: string }[] = [
  { id: 'warm', label: 'Warm', hint: 'Red, orange, yellow or yellow-green undertone' },
  { id: 'neutral', label: 'Neutral', hint: 'No undertone, or a green or magenta one that sits between warm and cool' },
  { id: 'cool', label: 'Cool', hint: 'Blue-green, blue or violet undertone' },
]
/** With a hue family picked, the same buttons mean warmer / middle / cooler within it. */
const LEAN_LABELS: Record<Temperature, { label: string; hint: (fam: string) => string }> = {
  warm: { label: 'Warmer', hint: (f) => `${f} that lean toward the warm side` },
  neutral: { label: 'Classic', hint: (f) => `${f} that lean neither way` },
  cool: { label: 'Cooler', hint: (f) => `${f} that lean toward the cool side` },
}
const FAMILY_LABEL: Record<Family, string> = {
  White: 'Whites', Neutral: 'Neutrals', Gray: 'Grays', Black: 'Blacks', Red: 'Reds',
  Orange: 'Oranges', Yellow: 'Yellows', Green: 'Greens', Blue: 'Blues', Purple: 'Purples',
}

/** A representative swatch for each family's filter button, taken from the catalogue itself. */
function familySwatches(catalog: Catalog): Record<Family, string> {
  const target: Record<Family, number> = { White: 86, Neutral: 58, Gray: 45, Black: 6, Red: 22, Orange: 38, Yellow: 62, Green: 35, Blue: 28, Purple: 22 }
  const out = {} as Record<Family, string>
  for (const fam of FAMILIES) {
    const pool = catalog.colors.filter((c) => c.family === fam && !c.retired && Math.abs(c.lrv - target[fam]) <= 4)
    pool.sort((a, b) => b.chroma - a.chroma)
    const pick = fam === 'White' || fam === 'Gray' || fam === 'Black' || fam === 'Neutral' ? pool[Math.floor(pool.length / 2)] : pool[0]
    out[fam] = pick?.hex ?? '#888'
  }
  return out
}

interface Props {
  catalog: Catalog
  filters: Filters
  onFilters: (f: Filters) => void
  favorites: Set<string>
  onSelect: (c: CatalogColor) => void
}

export function BrowseTab({ catalog, filters, onFilters, favorites, onSelect }: Props) {
  const [limit, setLimit] = useState(PAGE)
  const [moreOpen, setMoreOpen] = useState(filters.lrvMin > 0 || filters.lrvMax < 100 || filters.includeRetired)
  const deferred = useDeferredValue(filters)
  const results = useMemo(() => filterColors(catalog, deferred), [catalog, deferred])
  const swatches = useMemo(() => familySwatches(catalog), [catalog])
  const set = (patch: Partial<Filters>) => {
    setLimit(PAGE)
    onFilters({ ...filters, ...patch })
  }
  const toggleTemp = (t: Temperature) => set({ temperatures: filters.temperatures.includes(t) ? filters.temperatures.filter((x) => x !== t) : [...filters.temperatures, t] })
  const toggleBand = (b: Lightness) => set({ bands: filters.bands.includes(b) ? filters.bands.filter((x) => x !== b) : [...filters.bands, b] })
  const withinFamily = filters.family !== null && isHueFamily(filters.family)
  const filtered = JSON.stringify({ ...filters, query: '' }) !== JSON.stringify({ ...DEFAULT_FILTERS, query: '' })

  return (
    <div className="browse">
      <div className="search">
        <IconSearch className="search-icon" />
        <input
          className="input search-input"
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          placeholder="Search name or code"
          aria-label="Search Behr colors by name or code"
          value={filters.query}
          onChange={(e) => set({ query: e.target.value })}
        />
        {filters.query && (
          <button type="button" className="icon-btn search-clear" aria-label="Clear search" onClick={() => set({ query: '' })}><IconClose /></button>
        )}
      </div>

      <div className="families" role="group" aria-label="Color family">
        {FAMILIES.map((fam) => (
          <button
            key={fam}
            type="button"
            className="family"
            aria-pressed={filters.family === fam}
            onClick={() => set({ family: filters.family === fam ? null : fam })}
          >
            <span className="family-dot" style={{ background: swatches[fam] }} aria-hidden="true" />
            <span>{FAMILY_LABEL[fam]}</span>
          </button>
        ))}
      </div>

      <div className="filter-row">
        <div className="segmented" role="group" aria-label="Lightness">
          {BANDS.map((b) => (
            <button key={b.id} type="button" title={b.hint} aria-pressed={filters.bands.includes(b.id)} onClick={() => toggleBand(b.id)}>
              {b.label}
            </button>
          ))}
        </div>
        <div className="segmented" role="group" aria-label={withinFamily ? `Warmer or cooler ${FAMILY_LABEL[filters.family!].toLowerCase()}` : 'Undertone'}>
          {TEMPS.map((t) => (
            <button key={t.id} type="button"
              title={withinFamily ? LEAN_LABELS[t.id].hint(FAMILY_LABEL[filters.family!]) : t.hint}
              aria-pressed={filters.temperatures.includes(t.id)} onClick={() => toggleTemp(t.id)}>
              <span className={`temp-dot ${t.id}`} aria-hidden="true" />{withinFamily ? LEAN_LABELS[t.id].label : t.label}
            </button>
          ))}
        </div>
      </div>

      {moreOpen && (
        <div className="more-filters">
          <fieldset className="lrv-range">
            <legend>
              Light reflectance (LRV) <span className="muted">{filters.lrvMin} to {filters.lrvMax}</span>
            </legend>
            <label>
              <span>From</span>
              <input type="range" min={0} max={100} value={filters.lrvMin} aria-label="Lowest LRV"
                onChange={(e) => set({ lrvMin: Math.min(Number(e.target.value), filters.lrvMax) })} />
            </label>
            <label>
              <span>To</span>
              <input type="range" min={0} max={100} value={filters.lrvMax} aria-label="Highest LRV"
                onChange={(e) => set({ lrvMax: Math.max(Number(e.target.value), filters.lrvMin) })} />
            </label>
            <p className="hint">LRV is how much light a color reflects: 0 is black, 100 is white.</p>
          </fieldset>
          <label className="switch">
            <input type="checkbox" checked={filters.includeRetired} onChange={(e) => set({ includeRetired: e.target.checked })} />
            <span>Include retired colors <span className="muted">(no longer on Behr's chip display)</span></span>
          </label>
        </div>
      )}

      <div className="result-bar" aria-live="polite">
        <span>{results.length.toLocaleString()} {results.length === 1 ? 'color' : 'colors'}</span>
        <span className="result-actions">
          {filtered && <button type="button" className="link-btn" onClick={() => onFilters({ ...DEFAULT_FILTERS, query: filters.query })}>Reset</button>}
          <button type="button" className="link-btn" aria-expanded={moreOpen} onClick={() => setMoreOpen((o) => !o)}>
            {moreOpen ? 'Fewer filters' : 'More filters'}
          </button>
        </span>
      </div>

      {results.length === 0 ? (
        <p className="empty-note">No Behr colors match. Try fewer words, or reset the filters.</p>
      ) : (
        <>
          <ChipGrid colors={results.slice(0, limit)} onSelect={onSelect} favorites={favorites} label="Behr colors" showLean={withinFamily} />
          {results.length > limit && (
            <button type="button" className="btn show-more" onClick={() => setLimit((l) => l + PAGE * 2)}>
              Show more ({(results.length - limit).toLocaleString()} left)
            </button>
          )}
        </>
      )}
    </div>
  )
}
