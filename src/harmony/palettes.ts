/**
 * Rule-based Behr palettes that suit a room's fixed elements (floors, tile,
 * cabinets, sofas...), and a "works with your room?" check for any colour.
 * No AI service: everything here is colour-wheel and undertone rules.
 *
 * Every palette has four roles:
 *   - Walls: the main colour, chosen by the scheme.
 *   - Trim: a clean white whose undertone matches the walls (warm whites with
 *     warm walls, crisp whites with cool ones), clearly lighter than the walls.
 *   - Ceiling: lighter than the walls; a whisper of the wall colour when the
 *     walls are light and coloured, otherwise the trim white.
 *   - Door/Accent: a deep colour with strong contrast against the walls
 *     (at least 25 LRV apart), or the trim white when the walls are dark.
 */
import type { Catalog, CatalogColor } from '../catalog/catalog'
import { describeColor } from '../color/extract'
import { hexToLab, labToLch, type Lab, type LCh } from '../color/lab'
import { classifyUndertone, hueDiff, meanHue, type Temperature } from '../color/undertone'

export interface FixedInput {
  /** What it is, e.g. "Floor", "Sofa", "Tile sample". */
  label: string
  colors: { hex: string; weight: number }[]
}

export interface RoomSwatch {
  hex: string
  lab: Lab
  lch: LCh
  /** Share of the room's fixed colours, 0–1 (all add up to 1). */
  weight: number
  source: string
  name: string
}

export interface RoomProfile {
  swatches: RoomSwatch[]
  /** Overall undertone temperature of the fixed elements. */
  temperature: Temperature
  /** Average undertone hue of the near-neutral fixed colours (null when they have none). */
  undertoneHue: number | null
  /** The most noticeable colourful element (e.g. a wood floor or a green sofa), if any. */
  accent: RoomSwatch | null
}

export type Scheme = 'neutral' | 'monochromatic' | 'analogous' | 'complementary' | 'triadic'

export const SCHEME_TITLES: Record<Scheme, string> = {
  neutral: 'Safe neutral',
  monochromatic: 'Monochromatic',
  analogous: 'Analogous',
  complementary: 'Complementary',
  triadic: 'Triadic',
}

export interface Palette {
  id: string
  scheme: Scheme
  walls: CatalogColor
  trim: CatalogColor
  ceiling: CatalogColor
  door: CatalogColor
  /** One plain sentence on why it suits the room. */
  why: string
}

const gap = (a: number, b: number) => Math.abs(hueDiff(a, b))
const wrap = (h: number) => ((h % 360) + 360) % 360
const lower = (s: string) => s.toLowerCase()

export function buildProfile(items: FixedInput[]): RoomProfile {
  const raw: Omit<RoomSwatch, 'weight'>[] = []
  const weights: number[] = []
  const live = items.filter((i) => i.colors.length)
  for (const item of live) {
    const total = item.colors.reduce((s, c) => s + c.weight, 0) || 1
    for (const c of item.colors) {
      const lab = hexToLab(c.hex)
      raw.push({ hex: c.hex, lab, lch: labToLch(lab), source: item.label, name: describeColor(lab).name })
      weights.push(c.weight / total / live.length)
    }
  }
  const swatches = raw.map((s, i) => ({ ...s, weight: weights[i] }))
  // Temperature: a vote weighted by share and how visible the cast is.
  let warm = 0, cool = 0
  for (const s of swatches) {
    if (s.lch.C < 1.5) continue
    const t = classifyUndertone(s.lab).temperature
    const v = s.weight * Math.min(s.lch.C, 20)
    if (t === 'warm') warm += v
    else if (t === 'cool') cool += v
  }
  const temperature: Temperature = warm + cool === 0 ? 'neutral' : warm / (warm + cool) > 0.62 ? 'warm' : cool / (warm + cool) > 0.62 ? 'cool' : 'neutral'
  const tinted = swatches.filter((s) => s.lch.C >= 1.5 && s.lch.C < 20)
  const undertoneHue = tinted.length ? meanHue(tinted.flatMap((s) => Array(Math.max(1, Math.round(s.weight * 20))).fill(s.lch.h))) : null
  let accent: RoomSwatch | null = null
  for (const s of swatches) {
    if (s.lch.C < 10 || s.weight < 0.04) continue
    if (!accent || Math.sqrt(s.weight) * s.lch.C > Math.sqrt(accent.weight) * accent.lch.C) accent = s
  }
  return { swatches, temperature, undertoneHue, accent }
}

// ---------------------------------------------------------------- picking

type Rand = () => number

interface Target {
  hue: number | null
  hueTol: number
  cMin: number
  cMax: number
  cIdeal: number
  lrvMin: number
  lrvMax: number
  lrvIdeal: number
  temps?: Temperature[]
}

const pools = new WeakMap<Catalog, CatalogColor[]>()
const current = (catalog: Catalog) => {
  let p = pools.get(catalog)
  if (!p) { p = catalog.colors.filter((c) => !c.retired); pools.set(catalog, p) }
  return p
}

/** Best match for a target; with `rand`, a random pick among the closest few. */
function pick(catalog: Catalog, t: Target, rand: Rand | null, avoid: Set<string> = new Set(), topN = 6): CatalogColor | null {
  const scored: { c: CatalogColor; s: number }[] = []
  for (const c of current(catalog)) {
    if (avoid.has(c.code)) continue
    if (c.lrv < t.lrvMin || c.lrv > t.lrvMax || c.chroma < t.cMin || c.chroma > t.cMax) continue
    if (t.temps && !t.temps.includes(c.undertone.temperature)) continue
    let s = Math.abs(c.chroma - t.cIdeal) / 4 + Math.abs(c.lrv - t.lrvIdeal) / 10
    if (t.hue !== null && c.chroma >= 1.5) {
      const g = gap(c.hue, t.hue)
      if (g > t.hueTol) continue
      s += (g / t.hueTol) * 3
    }
    scored.push({ c, s })
  }
  if (!scored.length) return null
  scored.sort((a, b) => a.s - b.s)
  const i = rand ? Math.floor(rand() ** 1.4 * Math.min(topN, scored.length)) : 0
  return scored[i].c
}

/** A clean white for trim, matching the walls' undertone and clearly lighter than them. */
export function trimFor(catalog: Catalog, walls: CatalogColor, rand: Rand | null = null): CatalogColor {
  const temp = walls.undertone.temperature
  const ref = walls.chroma >= 1.5 ? walls.hue : temp === 'cool' ? 230 : 85
  const ideal = temp === 'warm' ? 3.2 : temp === 'cool' ? 1.6 : 1
  const minLrv = walls.lrv > 85 ? 80 : Math.max(82, walls.lrv + 6)
  const scored = current(catalog)
    .filter((c) => c.lrv >= minLrv && c.chroma < 8 && c.code !== walls.code)
    .map((c) => ({
      c,
      s: Math.abs(c.chroma - ideal) / 1.2 + (c.chroma >= 1.5 ? gap(c.hue, ref) / 30 : 0) + Math.max(0, 88 - c.lrv) / 3
        + (temp !== 'warm' && c.undertone.temperature === 'warm' && c.chroma > 2.5 ? 2 : 0)
        + (temp === 'warm' && c.undertone.temperature === 'cool' ? 3 : 0),
    }))
    .sort((a, b) => a.s - b.s)
  const i = rand ? Math.floor(rand() * Math.min(3, scored.length)) : 0
  return scored[i]?.c ?? walls
}

/** Ceiling: lighter than the walls. A faint version of a light coloured wall, otherwise the trim white. */
export function ceilingFor(catalog: Catalog, walls: CatalogColor, trim: CatalogColor): CatalogColor {
  if (walls.lrv >= 45 && walls.chroma >= 3) {
    const tint = pick(catalog, {
      hue: walls.hue, hueTol: 20, cMin: 1.5, cMax: Math.max(3, walls.chroma * 0.4), cIdeal: Math.max(2, walls.chroma * 0.25),
      lrvMin: Math.max(walls.lrv + 12, 80), lrvMax: 95, lrvIdeal: Math.max(walls.lrv + 18, 85),
    }, null, new Set([walls.code]))
    if (tint) return tint
  }
  return trim.lrv > walls.lrv ? trim : walls
}

/** Door/Accent: deep, with strong contrast; the trim white when the walls are already dark. */
function doorFor(catalog: Catalog, walls: CatalogColor, trim: CatalogColor, hue: number | null, chroma: number, rand: Rand | null): CatalogColor {
  if (walls.lrv < 35) return trim
  const lrvMax = Math.min(30, walls.lrv - 25)
  return pick(catalog, {
    hue, hueTol: hue === null ? 360 : 25, cMin: hue === null ? 0 : Math.min(4, chroma), cMax: hue === null ? 8 : 60, cIdeal: chroma,
    lrvMin: 4, lrvMax, lrvIdeal: rand ? 8 + rand() * 14 : 13,
  }, rand, new Set([walls.code])) ?? trim
}

function finish(catalog: Catalog, scheme: Scheme, walls: CatalogColor, doorHue: number | null, doorChroma: number, why: string, rand: Rand | null): Palette {
  const trim = trimFor(catalog, walls, rand)
  const ceiling = ceilingFor(catalog, walls, trim)
  const door = doorFor(catalog, walls, trim, doorHue, doorChroma, rand)
  return { id: `${scheme}:${walls.code}:${door.code}`, scheme, walls, trim, ceiling, door, why }
}

// ---------------------------------------------------------------- schemes

export interface SchemeOptions {
  rand?: Rand | null
  /** Wall colours not to use (e.g. recent surprises). */
  avoid?: Set<string>
  /** Preferred wall LRV (lighter or deeper walls). */
  lrv?: number
  /** For analogous: which side of the wheel (+1 or -1). */
  side?: 1 | -1
}

const sourceOf = (s: { source: string }) => `your ${lower(s.source)}`

/** The fixed element (by total share) whose colours have a visible cast of this temperature. */
function mainSource(room: RoomProfile, temp: Temperature): { source: string } | null {
  const totals = new Map<string, number>()
  for (const s of room.swatches) {
    if (s.lch.C < 1.5 || (temp !== 'neutral' && classifyUndertone(s.lab).temperature !== temp)) continue
    totals.set(s.source, (totals.get(s.source) ?? 0) + s.weight)
  }
  let best: string | null = null
  for (const [k, v] of totals) if (best === null || v > totals.get(best)!) best = k
  return best === null ? null : { source: best }
}

/** A palette for one scheme, never with walls that clash with the room's undertones. */
export function schemePalette(catalog: Catalog, room: RoomProfile, scheme: Scheme, o: SchemeOptions = {}): Palette | null {
  const avoid = new Set(o.avoid ?? [])
  for (let i = 0; i < 6; i++) {
    const p = rawScheme(catalog, room, scheme, { ...o, avoid })
    if (!p || checkFit(p.walls.lab, room)?.level !== 'clash') return p
    avoid.add(p.walls.code)
  }
  return null
}

function rawScheme(catalog: Catalog, room: RoomProfile, scheme: Scheme, o: SchemeOptions): Palette | null {
  const rand = o.rand ?? null
  const avoid = o.avoid ?? new Set<string>()
  const lrv = o.lrv ?? 60
  const jitter = (x: number) => (rand ? x * (0.75 + rand() * 0.5) : x)

  if (scheme === 'neutral') {
    const ref = room.undertoneHue ?? (room.temperature === 'warm' ? 80 : room.temperature === 'cool' ? 220 : null)
    const temps: Temperature[] = room.temperature === 'neutral' ? ['neutral', 'warm', 'cool'] : [room.temperature, 'neutral']
    const walls = pick(catalog, {
      hue: ref, hueTol: 40, cMin: ref === null ? 0 : 1.5, cMax: 10, cIdeal: ref === null ? 1.5 : jitter(4.5),
      lrvMin: Math.max(35, lrv - 20), lrvMax: Math.min(82, lrv + 18), lrvIdeal: lrv, temps,
    }, rand, avoid)
    if (!walls) return null
    const main = mainSource(room, walls.undertone.temperature)
    const wallName = describeColor(walls.lab).name
    const why = walls.undertone.hue && main
      ? `A soft ${wallName} with the same ${room.temperature === 'neutral' ? walls.undertone.hue : room.temperature} undertone as ${sourceOf(main)}, so it lets your furnishings lead.`
      : 'A true neutral with no undertone, so it sits quietly next to everything in the room.'
    const accent = room.accent
    return finish(catalog, scheme, walls, accent ? accent.lch.h : ref, accent ? Math.min(accent.lch.C, 22) : 4, why, rand)
  }

  // Colour-wheel schemes start from the room's most noticeable colour.
  const base = room.accent
  const baseHue = base ? base.lch.h : rand ? rand() * 360 : room.undertoneHue ?? 80
  const baseC = base ? base.lch.C : 25
  const baseText = base ? `the ${base.name} of ${sourceOf(base)}` : ''

  if (scheme === 'monochromatic') {
    const walls = pick(catalog, {
      hue: baseHue, hueTol: 15, cMin: 5, cMax: 30, cIdeal: jitter(Math.min(22, Math.max(7, baseC * 0.5))),
      lrvMin: Math.max(30, lrv - 22), lrvMax: Math.min(78, lrv + 15), lrvIdeal: lrv,
    }, rand, avoid)
    if (!walls) return null
    return finish(catalog, scheme, walls, baseHue, Math.max(10, baseC), base
      ? `A lighter, softer take on ${baseText}, with a deeper shade of it on the door.`
      : 'One color in light and deep shades: calm and pulled together.', rand)
  }
  if (scheme === 'analogous') {
    const side = o.side ?? 1
    const walls = pick(catalog, {
      hue: wrap(baseHue + side * 32), hueTol: 16, cMin: 4, cMax: 28, cIdeal: jitter(11),
      lrvMin: Math.max(32, lrv - 20), lrvMax: Math.min(78, lrv + 15), lrvIdeal: lrv,
    }, rand, avoid)
    if (!walls) return null
    return finish(catalog, scheme, walls, wrap(baseHue - side * 32), 16,
      base ? `Sits next to ${baseText} on the color wheel, so the room feels connected without being matchy.`
        : 'Two neighboring colors on the wheel. What stays in your room is neutral, so it sits happily with both.', rand)
  }
  if (scheme === 'complementary') {
    const walls = pick(catalog, {
      hue: wrap(baseHue + 180), hueTol: 22, cMin: 3, cMax: 20, cIdeal: jitter(9),
      lrvMin: Math.max(32, lrv - 20), lrvMax: Math.min(78, lrv + 15), lrvIdeal: lrv,
    }, rand, avoid)
    if (!walls) return null
    return finish(catalog, scheme, walls, wrap(baseHue + 180), 14,
      base ? `Opposite ${baseText} on the color wheel, so each makes the other look richer. Kept soft so it doesn't shout.`
        : 'Opposite colors on the wheel, kept soft. What stays in your room is neutral, so it balances them.', rand)
  }
  // triadic
  const walls = pick(catalog, {
    hue: wrap(baseHue + 120), hueTol: 20, cMin: 3, cMax: 18, cIdeal: jitter(8),
    lrvMin: Math.max(32, lrv - 20), lrvMax: Math.min(78, lrv + 15), lrvIdeal: lrv,
  }, rand, avoid)
  if (!walls) return null
  return finish(catalog, scheme, walls, wrap(baseHue + 240), 14,
    base ? `Balances ${baseText} with two colors spaced evenly around the wheel, muted so nothing competes.`
      : 'Colors spaced evenly around the wheel, muted so nothing competes with your neutral pieces.', rand)
}

/** The suggestions list: a couple of safe neutrals, then one of each colour-wheel scheme. */
export function suggestPalettes(catalog: Catalog, room: RoomProfile): Palette[] {
  const out: Palette[] = []
  const seen = new Set<string>()
  const add = (p: Palette | null) => { if (p && !seen.has(p.walls.code)) { seen.add(p.walls.code); out.push(p) } }
  add(schemePalette(catalog, room, 'neutral', { lrv: 66 }))
  add(schemePalette(catalog, room, 'neutral', { lrv: 50, avoid: new Set(seen) }))
  for (const s of ['monochromatic', 'analogous', 'complementary', 'triadic'] as const) add(schemePalette(catalog, room, s, { avoid: new Set(seen) }))
  return out
}

const SURPRISE_WEIGHTS: [Scheme, number][] = [['neutral', 0.3], ['monochromatic', 0.15], ['analogous', 0.2], ['complementary', 0.2], ['triadic', 0.15]]

/**
 * A fresh palette every time: a random scheme, lightness and side of the
 * wheel, a random pick among the closest Behr colours, and never one of the
 * wall colours in `avoid` (the recent surprises).
 */
export function surprisePalette(catalog: Catalog, room: RoomProfile, rand: Rand, avoid: Set<string>, last?: Scheme): Palette | null {
  for (let attempt = 0; attempt < 10; attempt++) {
    let r = rand() * SURPRISE_WEIGHTS.reduce((s, [, w]) => s + w, 0)
    let scheme: Scheme = 'neutral'
    for (const [s, w] of SURPRISE_WEIGHTS) { r -= w; if (r <= 0) { scheme = s; break } }
    // Change the kind of idea from one tap to the next (most of the time).
    if (scheme === last && attempt < 3 && rand() < 0.7) continue
    const p = schemePalette(catalog, room, scheme, { rand, avoid, lrv: 44 + rand() * 32, side: rand() < 0.5 ? 1 : -1 })
    if (p) return p
  }
  return schemePalette(catalog, room, 'neutral', { rand, avoid: new Set() })
}

// ---------------------------------------------------------------- fit check

export type FitLevel = 'good' | 'caution' | 'clash'
export interface Fit { level: FitLevel; text: string }

/** Does a paint colour suit the room's fixed elements? Flags undertone clashes. */
export function checkFit(paint: Lab, room: RoomProfile): Fit | null {
  if (!room.swatches.length) return null
  const p = labToLch(paint)
  const pu = classifyUndertone(paint)
  const pName = describeColor(paint).name
  let caution: string | null = null
  let clash: string | null = null
  // Biggest first, so the message names the most important thing.
  for (const s of [...room.swatches].sort((a, b) => b.weight - a.weight)) {
    if (s.weight < 0.08 || s.lch.C < 2.5 || p.C < 2.5) continue
    const su = classifyUndertone(s.lab)
    const g = gap(p.h, s.lch.h)
    const opposite = (pu.temperature === 'warm' && su.temperature === 'cool') || (pu.temperature === 'cool' && su.temperature === 'warm')
    const where = sourceOf(s)
    // Undertone clashes are a neutrals problem: a soft colour (chroma 8+) reads as a colour, not a neutral.
    const paintNeutral = p.C < 8, fixedNeutral = s.lch.C < 15
    if (paintNeutral && fixedNeutral) {
      const clear = p.C >= 4 && s.lch.C >= 4
      if (clear && pu.hue !== su.hue && (opposite || g > 45)) clash ??= `Its ${pu.hue} undertone may clash with the ${su.hue} undertone of ${where}.`
      else if (pu.hue !== su.hue && (opposite || g > 35)) caution ??= `Its ${pu.hue} undertone is a little different from the ${su.hue} undertone of ${where}. Check a sample next to it.`
    } else if (paintNeutral) {
      // The classic one: cool grays next to warm wood.
      if (pu.temperature === 'cool' && su.temperature === 'warm' && p.C >= 4) caution ??= `Its cool ${pu.hue} undertone can look cold next to the ${s.name} of ${where}. Fine if you want contrast.`
    } else if (!fixedNeutral && p.C >= 15) {
      const fits = g < 40 || g > 150 || Math.abs(g - 120) < 20
      if (!fits) caution ??= `This ${pName} and the ${s.name} of ${where} may compete for attention.`
    }
  }
  if (clash) return { level: 'clash', text: clash }
  if (caution) return { level: 'caution', text: caution }
  if (p.C < 2.5) return { level: 'good', text: 'A true neutral with no undertone, so it goes with everything in your room.' }
  const main = p.C < 15 && pu.temperature !== 'neutral' ? mainSource(room, pu.temperature) : null
  return { level: 'good', text: main ? `Shares the ${pu.temperature} undertone of ${sourceOf(main)}.` : 'Nothing in your room clashes with it.' }
}
