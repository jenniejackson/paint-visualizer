import type { Surface } from '../projects/db'
import { codeKey, type Catalog, type CatalogColor } from '../catalog/catalog'

/** The Behr colour chosen for a surface, once the catalogue has loaded. */
export function colorOf(catalog: Catalog | null, s: Surface): CatalogColor | undefined {
  return s.colorCode && catalog ? catalog.byCode.get(codeKey(s.colorCode)) : undefined
}
