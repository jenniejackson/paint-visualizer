/**
 * The Behr colour catalogue: format, searching, filtering and nearest-colour matching.
 *
 * The data file is public/data/behr-colors.json, built by scripts/build-behr-catalog.mjs
 * (see that script for where the data comes from). The JSON format, in case you ever
 * want to supply the data yourself:
 *
 *   {
 *     "meta": { "source": "...", "retrievedAt": "YYYY-MM-DD", ... },
 *     "colors": [
 *       { "code": "PPU18-10", "name": "Natural Gray", "hex": "#c4c0bb", "lrv": 53,
 *         "family": "Neutral",            // hue family used for browsing
 *         "lrvEst": true,                 // optional: LRV estimated from the hex
 *         "collection": "Marquee",        // optional
 *         "retired": true }               // optional: no longer on Behr's current chip list
 *     ]
 *   }
 */
import { deltaE2000 } from '../color/deltaE'
import { hexToLab, labToLch, type Lab } from '../color/lab'
import { lightnessBand, type Lightness } from '../color/lrv'
import { classifyUndertone, familyLean, isHueFamily, meanHue, type FamilyLean, type Lean, type Temperature, type Undertone } from '../color/undertone'

export const FAMILIES = ['White', 'Neutral', 'Gray', 'Black', 'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple'] as const
export type Family = (typeof FAMILIES)[number]

export interface CatalogColorRecord {
  code: string
  name: string
  hex: string
  lrv: number
  lrvEst?: boolean
  family: Family
  collection?: string
  retired?: boolean
}

export interface CatalogFile {
  meta: { source: string; retrievedAt: string; count: number; [k: string]: unknown }
  colors: CatalogColorRecord[]
}

export interface CatalogColor extends CatalogColorRecord {
  lab: Lab
  /** Hue angle 0–360 (LCh), used to sort within a family. */
  hue: number
  chroma: number
  band: Lightness
  undertone: Undertone
  /** Warmer / cooler than the rest of its family (hue families only: reds to purples). */
  lean?: FamilyLean
  /** Lowercased name + code without punctuation, for search. */
  searchKey: string
}

export interface Catalog {
  meta: CatalogFile['meta']
  colors: CatalogColor[]
  byCode: Map<string, CatalogColor>
}

const squash = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, '')
export const codeKey = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '')

export function buildCatalog(file: CatalogFile): Catalog {
  const colors = file.colors.map((c): CatalogColor => {
    const lab = hexToLab(c.hex)
    const { C, h } = labToLch(lab)
    return { ...c, lab, hue: h, chroma: C, band: lightnessBand(c.lrv), undertone: classifyUndertone(lab), searchKey: `${squash(c.name)} ${squash(c.code)} ${codeKey(c.code).toLowerCase()}` }
  })
  // Each hue family's centre: the average hue of its current, clearly coloured members.
  for (const fam of FAMILIES) {
    if (!isHueFamily(fam)) continue
    const members = colors.filter((c) => c.family === fam)
    const center = meanHue(members.filter((c) => !c.retired && c.chroma >= 4).map((c) => c.hue))
    for (const c of members) c.lean = familyLean(c.lab, fam, center)
  }
  return { meta: file.meta, colors, byCode: new Map(colors.map((c) => [codeKey(c.code), c])) }
}

/**
 * The Warm / Neutral / Cool filter. With a hue family picked (Reds to Purples) it
 * means warmer / middle / cooler *within that family*, since e.g. every blue is
 * cool in absolute terms; otherwise it means the colour's own temperature.
 */
const LEAN_AS_TEMPERATURE: Record<Lean, Temperature> = { warmer: 'warm', middle: 'neutral', cooler: 'cool' }

export interface Filters {
  query: string
  family: Family | null
  bands: Lightness[]
  /** See LEAN_AS_TEMPERATURE. */
  temperatures: Temperature[]
  lrvMin: number
  lrvMax: number
  includeRetired: boolean
}

export const DEFAULT_FILTERS: Filters = { query: '', family: null, bands: [], temperatures: [], lrvMin: 0, lrvMax: 100, includeRetired: false }

/**
 * Filter and order colours for browsing.
 * - Search matches every word against name and code ("ppu18 06", "natural gray").
 *   Exact code matches come first and are shown even if retired.
 * - Without a search, colours are ordered like a fan deck: by hue, then light to dark.
 */
export function filterColors(catalog: Catalog, f: Filters): CatalogColor[] {
  const words = squash(f.query).split(/\s+/).filter(Boolean)
  const exact = words.length ? catalog.byCode.get(codeKey(f.query)) : undefined
  const bandSet = f.bands.length ? new Set(f.bands) : null
  const tempSet = f.temperatures.length ? new Set(f.temperatures) : null
  const out = catalog.colors.filter((c) => {
    if (c === exact) return false
    if (!f.includeRetired && c.retired) return false
    if (f.family && c.family !== f.family) return false
    if (bandSet && !bandSet.has(c.band)) return false
    if (tempSet && !tempSet.has(f.family && c.lean ? LEAN_AS_TEMPERATURE[c.lean.lean] : c.undertone.temperature)) return false
    if (c.lrv < f.lrvMin || c.lrv > f.lrvMax) return false
    return words.every((w) => c.searchKey.includes(w))
  })
  if (words.length) {
    const q = squash(f.query)
    const rank = (c: CatalogColor) => (squash(c.name) === q ? 0 : squash(c.name).startsWith(q) ? 1 : c.searchKey.split(' ').some((t) => t.startsWith(words[0])) ? 2 : 3)
    out.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
  } else {
    out.sort(fanDeckOrder)
  }
  return exact ? [exact, ...out] : out
}

/** Near-neutrals first (by warmth), then by hue; within a strip, light to dark. */
export function fanDeckOrder(a: CatalogColor, b: CatalogColor): number {
  const strip = (c: CatalogColor) => (c.chroma < 5 ? -1 : Math.floor(((c.hue + 15) % 360) / 12))
  return strip(a) - strip(b) || b.lrv - a.lrv
}

export interface Match {
  color: CatalogColor
  deltaE: number
}

/** The `n` catalogue colours closest to `target` by CIEDE2000. */
export function nearestColors(catalog: Catalog, target: Lab, n = 5, includeRetired = false): Match[] {
  const best: Match[] = []
  for (const color of catalog.colors) {
    if (!includeRetired && color.retired) continue
    // Shortcut: ΔE00 is at least |ΔL| / SL and SL ≤ 1.75, so a colour whose lightness
    // alone is further off than that can't beat the current 5th best.
    if (best.length === n && Math.abs(color.lab.L - target.L) > 1.8 * best[n - 1].deltaE) continue
    const d = deltaE2000(target, color.lab)
    if (best.length < n || d < best[n - 1].deltaE) {
      best.push({ color, deltaE: d })
      best.sort((x, y) => x.deltaE - y.deltaE)
      if (best.length > n) best.pop()
    }
  }
  return best
}
