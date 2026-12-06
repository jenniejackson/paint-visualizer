/**
 * The Behr colour picker: browse/search, match a hex or a spot on the photo,
 * and favourites/recents. On iPad portrait it sits under the photo; on wider
 * screens it is a column beside it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { DEFAULT_FILTERS, type CatalogColor, type Filters } from '../catalog/catalog'
import { useCatalog } from '../catalog/useCatalog'
import { repo } from '../projects/repo'
import { IconClose } from '../ui/icons'
import { BrowseTab } from './BrowseTab'
import { ColorDetail } from './ColorDetail'
import { MatchTab, type PhotoPick } from './MatchTab'
import { SavedTab } from './SavedTab'
import type { Fit } from '../harmony/palettes'

export type ColorTab = 'browse' | 'match' | 'saved'

interface Props {
  tab: ColorTab
  onTab: (t: ColorTab) => void
  matchHex: string
  onMatchHex: (hex: string) => void
  photoPick?: PhotoPick | null
  adjustPick: boolean
  onAdjustPick: (on: boolean) => void
  picking: boolean
  canPick: boolean
  onPick: () => void
  onClose: () => void
  /** "Works with your room?" for a colour (only when the room's fixed elements are known). */
  fitOf?: (lab: CatalogColor['lab']) => Fit | null
  /** When set, the panel is choosing a paint colour for a surface. */
  assign?: {
    surfaceName: string
    currentCode?: string
    onAssign: (c: CatalogColor) => void
    onCancel: () => void
    /** The colour being looked at, to preview on the photo (null when none). */
    onPreview: (c: CatalogColor | null) => void
  }
}

// Filters survive closing and reopening the panel (and switching photos) for this visit.
let savedFilters: Filters = DEFAULT_FILTERS

export function ColorPanel({ tab, onTab, matchHex, onMatchHex, photoPick, adjustPick, onAdjustPick, picking, canPick, onPick, onClose, fitOf, assign }: Props) {
  const { catalog, error, retry } = useCatalog()
  const [filters, setFiltersState] = useState<Filters>(savedFilters)
  const setFilters = (f: Filters) => { savedFilters = f; setFiltersState(f) }
  const [detail, setDetail] = useState<CatalogColor | null>(null)
  const favoriteCodes = useLiveQuery(() => repo.listFavorites(), [], [] as string[])
  const recentCodes = useLiveQuery(() => repo.listRecents(), [], [] as string[])
  const favorites = useMemo(() => new Set(favoriteCodes), [favoriteCodes])
  const scroller = useRef<HTMLDivElement>(null)
  const listScroll = useRef(0)

  const open = useCallback((c: CatalogColor) => {
    if (!detail && scroller.current) listScroll.current = scroller.current.scrollTop
    setDetail(c)
    void repo.addRecent(c.code)
    scroller.current?.scrollTo({ top: 0 })
  }, [detail])

  const back = useCallback(() => {
    setDetail(null)
    requestAnimationFrame(() => scroller.current?.scrollTo({ top: listScroll.current }))
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (detail) { e.preventDefault(); back() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [detail, back])

  const onPreview = assign?.onPreview
  useEffect(() => { onPreview?.(detail) }, [detail, onPreview])

  const switchTab = (t: ColorTab) => { setDetail(null); onTab(t) }

  return (
    <aside className="color-panel" aria-label={assign ? `Choose a color for ${assign.surfaceName}` : 'Behr colors'}>
      {assign && (
        <div className="assign-bar" role="status">
          <span>Choose a color for <strong>{assign.surfaceName}</strong></span>
          <button type="button" className="link-btn" onClick={assign.onCancel}>Cancel</button>
        </div>
      )}
      <div className="panel-head">
        <div className="tabs" role="tablist" aria-label="Color tools">
          {([['browse', 'Browse'], ['match', 'Match'], ['saved', 'Saved']] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls="color-panel-body" onClick={() => switchTab(id)}>
              {label}
              {id === 'saved' && favoriteCodes.length > 0 && <span className="tab-count">{favoriteCodes.length}</span>}
            </button>
          ))}
        </div>
        {!assign && <button type="button" className="icon-btn" aria-label="Close colors" onClick={onClose}><IconClose /></button>}
      </div>

      <div className="panel-body" id="color-panel-body" role="tabpanel" aria-labelledby={`tab-${tab}`} ref={scroller}>
        {error && (
          <div className="panel-msg" role="alert">
            <p>{error}</p>
            <button type="button" className="btn" onClick={retry}>Try again</button>
          </div>
        )}
        {!catalog && !error && <p className="panel-msg" role="status">Loading Behr colors…</p>}
        {catalog && detail && (
          <ColorDetail
            catalog={catalog}
            color={detail}
            favorite={favorites.has(detail.code)}
            onToggleFavorite={() => void repo.toggleFavorite(detail.code)}
            onSelect={open}
            onFindSimilar={() => { onMatchHex(detail.hex); switchTab('match') }}
            onBack={back}
            fit={fitOf?.(detail.lab) ?? null}
            use={assign ? {
              label: assign.currentCode === detail.code ? `${assign.surfaceName} uses this color` : `Use for ${assign.surfaceName}`,
              current: assign.currentCode === detail.code,
              onUse: () => assign.onAssign(detail),
            } : undefined}
          />
        )}
        {catalog && !detail && tab === 'browse' && (
          <BrowseTab catalog={catalog} filters={filters} onFilters={setFilters} favorites={favorites} onSelect={open} />
        )}
        {catalog && !detail && tab === 'match' && (
          <MatchTab catalog={catalog} photoPick={photoPick} adjust={adjustPick} onAdjust={onAdjustPick} hex={matchHex} onHex={onMatchHex} picking={picking} canPick={canPick} onPick={onPick}
            includeRetired={filters.includeRetired} onSelect={open} />
        )}
        {catalog && !detail && tab === 'saved' && (
          <SavedTab catalog={catalog} favoriteCodes={favoriteCodes} recentCodes={recentCodes} favorites={favorites}
            onSelect={open} onClearRecents={() => void repo.clearRecents()} />
        )}
        <p className="disclaimer">
          Screen colors are approximations. Always check a real Behr sample in your room's light before buying.
        </p>
      </div>
    </aside>
  )
}
