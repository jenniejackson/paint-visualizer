/**
 * The shopping list for one scheme: each painted surface with its colour,
 * sheen and estimated paint, the cans to buy (same colour and sheen added
 * together), the sample list, and a plain-text version to copy. Pure; tested
 * in tests/estimate.test.ts.
 */
import type { Surface } from '../projects/db'
import { codeKey, type Catalog, type CatalogColor } from '../catalog/catalog'
import { SHEEN_LABELS, type Sheen } from '../color/recolor'
import { estimateFor, purchaseFor, purchaseText, recommendedSheen, surfaceArea, type Estimate, type Purchase, type RoomSize, type SheenAdvice } from './estimate'
import type { PaintChoice } from './roomRender'

export interface ListRow {
  surface: Surface
  color: CatalogColor
  sheen: Sheen
  advice: SheenAdvice
  estimate: Estimate
}

export interface BuyLine {
  color: CatalogColor
  sheen: Sheen
  surfaces: string[]
  gallons: number
  purchase: Purchase
}

export function listRows(choices: PaintChoice[], surfaces: Surface[], room: RoomSize, catalog: Catalog): ListRow[] {
  const byId = new Map(surfaces.map((s) => [s.id, s]))
  const colored = choices.filter((c) => c.colorCode && catalog.byCode.has(codeKey(c.colorCode)) && byId.has(c.surfaceId))
  const customIds = colored.filter((c) => byId.get(c.surfaceId)!.kind === 'custom').map((c) => c.surfaceId)
  return colored.map((c) => {
    const surface = byId.get(c.surfaceId)!
    const area = surfaceArea(surface.kind, room, { surfaceId: surface.id, customIds })
    return {
      surface,
      color: catalog.byCode.get(codeKey(c.colorCode!))!,
      sheen: c.sheen,
      advice: recommendedSheen(surface.kind, room.roomType, surface.name),
      estimate: estimateFor(area, room),
    }
  })
}

/** Cans to buy: surfaces with the same colour and sheen share cans. */
export function buyLines(rows: ListRow[]): BuyLine[] {
  const groups = new Map<string, BuyLine>()
  for (const r of rows) {
    const k = `${r.color.code}|${r.sheen}`
    const g = groups.get(k) ?? { color: r.color, sheen: r.sheen, surfaces: [], gallons: 0, purchase: purchaseFor(0) }
    g.surfaces.push(r.surface.name)
    g.gallons += r.estimate.gallons
    groups.set(k, g)
  }
  return [...groups.values()].map((g) => ({ ...g, purchase: purchaseFor(g.gallons) }))
}

export interface SampleLine {
  color: CatalogColor
  /** Where it's used, e.g. "Soft greige: Walls". */
  usedIn: string[]
}

/** Every distinct colour across the given schemes (and favourites), in first-seen order. */
export function sampleLines(options: { title: string; choices: PaintChoice[] }[], catalog: Catalog, favorites: string[] = []): SampleLine[] {
  const lines = new Map<string, { color: CatalogColor; uses: Map<string, string[]> }>()
  const add = (code: string, title: string, surface?: string) => {
    const color = catalog.byCode.get(codeKey(code))
    if (!color) return
    const l = lines.get(color.code) ?? { color, uses: new Map<string, string[]>() }
    const list = l.uses.get(title) ?? []
    if (surface && !list.includes(surface)) list.push(surface)
    l.uses.set(title, list)
    lines.set(color.code, l)
  }
  for (const o of options) for (const c of o.choices) if (c.colorCode) add(c.colorCode, o.title, c.name)
  for (const f of favorites) add(f, 'Favorite')
  return [...lines.values()].map((l) => ({
    color: l.color,
    usedIn: [...l.uses].map(([title, surfaces]) => (surfaces.length ? `${title}: ${surfaces.join(', ')}` : title)),
  }))
}

const lrvText = (c: CatalogColor) => `LRV ${Math.round(c.lrv)}${c.lrvEst ? ' (est.)' : ''}`

export function shoppingText(title: string, rows: ListRow[], room: RoomSize): string {
  const lines = [`Behr paint for ${title}`, '']
  for (const b of buyLines(rows)) {
    lines.push(`• ${b.color.name} ${b.color.code}, ${SHEEN_LABELS[b.sheen]}: ${purchaseText(b.purchase)} (${b.surfaces.join(', ')})`)
  }
  lines.push('', 'Details')
  for (const r of rows) {
    lines.push(`${r.surface.name}: ${r.color.name} ${r.color.code} (${r.color.hex.toUpperCase()}, ${lrvText(r.color)}), ${SHEEN_LABELS[r.sheen]}, about ${Math.round(r.estimate.area)} sq ft, ${r.estimate.gallons.toFixed(2)} gal`)
  }
  lines.push('', `Room ${room.length} × ${room.width} ft, ${room.height} ft high; ${room.doors} door(s), ${room.windows} window(s); ${room.coats} coats at ${room.coverage} sq ft per gallon.`)
  lines.push('Screen colors are approximations. Check a real sample in your room before buying.')
  return lines.join('\n')
}

export function samplesText(title: string, samples: SampleLine[]): string {
  const lines = [`Behr color samples for ${title}`, '']
  for (const s of samples) lines.push(`• ${s.color.name} ${s.color.code} (${s.color.hex.toUpperCase()}, ${lrvText(s.color)}): 1 sample`)
  lines.push('', `${samples.length} sample${samples.length === 1 ? '' : 's'}.`)
  return lines.join('\n')
}

export { lrvText }
