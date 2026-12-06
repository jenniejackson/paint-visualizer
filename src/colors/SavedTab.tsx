import type { Catalog, CatalogColor } from '../catalog/catalog'
import { codeKey } from '../catalog/catalog'
import { ChipGrid } from './ColorChip'

interface Props {
  catalog: Catalog
  favoriteCodes: string[]
  recentCodes: string[]
  favorites: Set<string>
  onSelect: (c: CatalogColor) => void
  onClearRecents: () => void
}

const lookup = (catalog: Catalog, codes: string[]) => codes.map((c) => catalog.byCode.get(codeKey(c))).filter((c): c is CatalogColor => !!c)

export function SavedTab({ catalog, favoriteCodes, recentCodes, favorites, onSelect, onClearRecents }: Props) {
  const favs = lookup(catalog, favoriteCodes)
  const recents = lookup(catalog, recentCodes)
  return (
    <div className="saved">
      <section aria-labelledby="fav-h">
        <h3 id="fav-h" className="section-h">Favorites</h3>
        {favs.length ? (
          <ChipGrid colors={favs} onSelect={onSelect} favorites={favorites} label="Favorite colors" />
        ) : (
          <p className="empty-note">Open any color and tap <strong>Add to favorites</strong> to keep it here. Favorites are shared by all your rooms.</p>
        )}
      </section>
      <section aria-labelledby="recent-h">
        <div className="section-head">
          <h3 id="recent-h" className="section-h">Recently viewed</h3>
          {recents.length > 0 && <button type="button" className="link-btn" onClick={onClearRecents}>Clear</button>}
        </div>
        {recents.length ? (
          <ChipGrid colors={recents} onSelect={onSelect} favorites={favorites} label="Recently viewed colors" />
        ) : (
          <p className="empty-note">Colors you open show up here.</p>
        )}
      </section>
    </div>
  )
}
