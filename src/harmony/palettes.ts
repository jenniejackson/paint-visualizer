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
import { deltaE2000 } from '../color/deltaE'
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
  /** Set for Surprise me palettes made for a mood. */
  mood?: MoodId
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
  if (trim.lrv > walls.lrv) return trim
  // Very light walls: a still lighter white with the same undertone, or the wall colour itself.
  const lighter = current(catalog)
    .filter((c) => c.lrv > walls.lrv && c.chroma < 6 && c.undertone.temperature !== (walls.undertone.temperature === 'warm' ? 'cool' : 'warm'))
    .sort((a, b) => a.lrv - b.lrv)[0]
  return lighter ?? walls
}

/** Door/Accent: deep, with strong contrast; the trim white when the walls are already dark. */
function doorFor(catalog: Catalog, walls: CatalogColor, trim: CatalogColor, hue: number | null, chroma: number, rand: Rand | null, avoid: Set<string> = new Set()): CatalogColor {
  if (walls.lrv < 35) return trim
  const lrvMax = Math.min(30, walls.lrv - 25)
  return pick(catalog, {
    hue, hueTol: hue === null ? 360 : 25, cMin: hue === null ? 0 : Math.min(4, chroma), cMax: hue === null ? 8 : 60, cIdeal: chroma,
    lrvMin: 4, lrvMax, lrvIdeal: rand ? 8 + rand() * 14 : 13,
  }, rand, new Set([walls.code, ...avoid])) ?? trim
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

// ---------------------------------------------------------------- moods

export type MoodId =
  | 'moody' | 'earthy' | 'coastal' | 'airy' | 'cozy' | 'fresh' | 'warm-neutral' | 'soft-minimal' | 'jewel'
  | 'scandinavian' | 'japandi' | 'cottage' | 'farmhouse' | 'traditional' | 'modern-organic' | 'mid-century' | 'seventies' | 'industrial' | 'eclectic' | 'maximalist'
  | 'spanish-revival' | 'craftsman' | 'hollywood-regency' | 'california-modern' | 'desert'

export type MoodGroup = 'feel' | 'style' | 'local'
export const MOOD_GROUPS: { id: MoodGroup; label: string }[] = [
  { id: 'feel', label: 'Moods' },
  { id: 'style', label: 'Design styles' },
  { id: 'local', label: 'Los Feliz and LA' },
]

interface Mood {
  id: MoodId
  label: string
  group: MoodGroup
  /** Wall lightness (LRV) and colourfulness (chroma) ranges. */
  lrv: [number, number]
  chroma: [number, number]
  /** Hue centres (LCh degrees) the walls draw from; null = a neutral in the room's own undertone. */
  hues: (number | null)[]
  hueTol: number
  /** Door/accent hues, when the style has signature door colours (otherwise the walls' other hues). */
  doorHues?: number[]
  doorChroma: number
}

/*
 * Moods and styles for Surprise me. Each narrows the walls to a lightness,
 * colourfulness and set of hues; the room still decides which of those hues
 * fit (ones that echo or set off its main colour are favoured), and clashing
 * undertones are never picked. Rough LCh hues: pink 10–20, red 25–35,
 * terracotta 40–50, orange 55–70, gold/yellow 80–95, olive 100–115,
 * green 125–155, teal 180–200, blue 230–260, navy 265, violet 300, plum 330.
 */
export const MOODS: Mood[] = [
  // ----- moods
  { id: 'moody', label: 'Moody', group: 'feel', lrv: [5, 28], chroma: [2, 22], hues: [255, 270, 150, 170, 195, 330, null], hueTol: 18, doorChroma: 10 },
  { id: 'earthy', label: 'Earthy', group: 'feel', lrv: [22, 58], chroma: [8, 30], hues: [45, 60, 80, 105, 125, null], hueTol: 14, doorChroma: 18 },
  { id: 'coastal', label: 'Coastal', group: 'feel', lrv: [50, 80], chroma: [4, 20], hues: [195, 215, 235, 250, 85, null], hueTol: 14, doorChroma: 14 },
  { id: 'airy', label: 'Light and airy', group: 'feel', lrv: [72, 90], chroma: [1, 9], hues: [null, null, 85, 200, 250, 30], hueTol: 30, doorChroma: 6 },
  { id: 'cozy', label: 'Cozy', group: 'feel', lrv: [38, 68], chroma: [5, 24], hues: [25, 45, 65, 80, null], hueTol: 14, doorChroma: 16 },
  { id: 'fresh', label: 'Fresh', group: 'feel', lrv: [52, 80], chroma: [8, 28], hues: [120, 140, 160, 180], hueTol: 14, doorChroma: 16 },
  { id: 'warm-neutral', label: 'Warm neutral', group: 'feel', lrv: [48, 78], chroma: [3, 10], hues: [65, 80, 90, null], hueTol: 16, doorChroma: 6 },
  { id: 'soft-minimal', label: 'Soft minimal', group: 'feel', lrv: [70, 88], chroma: [0, 5], hues: [null, null, 85], hueTol: 30, doorChroma: 3 },
  { id: 'jewel', label: 'Jewel tones', group: 'feel', lrv: [5, 30], chroma: [16, 50], hues: [155, 185, 265, 300, 20], hueTol: 16, doorHues: [85, 30], doorChroma: 30 },
  // ----- design styles
  { id: 'scandinavian', label: 'Scandinavian', group: 'style', lrv: [72, 90], chroma: [0, 6], hues: [null, null, 220, 200], hueTol: 25, doorHues: [230, 200], doorChroma: 6 },
  { id: 'japandi', label: 'Japandi', group: 'style', lrv: [45, 78], chroma: [3, 12], hues: [75, 90, 110, null], hueTol: 14, doorHues: [70, 60], doorChroma: 5 },
  { id: 'cottage', label: 'Cottage', group: 'style', lrv: [55, 82], chroma: [6, 22], hues: [20, 130, 240, 88], hueTol: 14, doorChroma: 14 },
  { id: 'farmhouse', label: 'Farmhouse', group: 'style', lrv: [65, 88], chroma: [1, 8], hues: [null, 85, 200], hueTol: 20, doorHues: [250, 80], doorChroma: 2 },
  { id: 'traditional', label: 'Traditional', group: 'style', lrv: [40, 75], chroma: [4, 18], hues: [85, 130, 230, null], hueTol: 14, doorHues: [150, 260, 25], doorChroma: 14 },
  { id: 'modern-organic', label: 'Modern organic', group: 'style', lrv: [50, 80], chroma: [3, 14], hues: [70, 85, 110, null], hueTol: 14, doorHues: [60, 110], doorChroma: 10 },
  { id: 'mid-century', label: 'Mid-century modern', group: 'style', lrv: [35, 70], chroma: [12, 40], hues: [60, 85, 180, 120], hueTol: 14, doorChroma: 30 },
  { id: 'seventies', label: '70s', group: 'style', lrv: [30, 60], chroma: [15, 40], hues: [50, 80, 112, 30], hueTol: 14, doorChroma: 25 },
  { id: 'industrial', label: 'Industrial', group: 'style', lrv: [15, 55], chroma: [0, 8], hues: [null, null, 235, 60], hueTol: 25, doorHues: [55, 240], doorChroma: 5 },
  { id: 'eclectic', label: 'Eclectic', group: 'style', lrv: [30, 70], chroma: [10, 35], hues: [30, 90, 170, 220, 330], hueTol: 16, doorChroma: 28 },
  { id: 'maximalist', label: 'Maximalist', group: 'style', lrv: [12, 55], chroma: [20, 50], hues: [10, 40, 160, 190, 265, 300], hueTol: 14, doorChroma: 35 },
  // ----- Los Feliz and LA: the neighbourhood's 1920s Spanish and Craftsman homes, Hollywood glamour,
  // mid-century hillside houses and the dry-hills palette of Griffith Park.
  { id: 'spanish-revival', label: 'Spanish Colonial Revival', group: 'local', lrv: [65, 88], chroma: [3, 14], hues: [80, 70, 88, null], hueTol: 14, doorHues: [40, 25, 150], doorChroma: 25 },
  { id: 'craftsman', label: 'California Craftsman', group: 'local', lrv: [25, 60], chroma: [8, 26], hues: [100, 60, 35, 195, 120], hueTol: 14, doorHues: [35, 100], doorChroma: 20 },
  { id: 'hollywood-regency', label: 'Hollywood Regency', group: 'local', lrv: [8, 72], chroma: [8, 40], hues: [15, 160, 250, null], hueTol: 14, doorHues: [255, 160, 0], doorChroma: 4 },
  { id: 'california-modern', label: 'California modern', group: 'local', lrv: [68, 88], chroma: [2, 9], hues: [null, 85, 75], hueTol: 18, doorHues: [45, 190, 88], doorChroma: 35 },
  { id: 'desert', label: 'California desert', group: 'local', lrv: [40, 75], chroma: [8, 26], hues: [40, 60, 110, 25], hueTol: 14, doorHues: [40, 115], doorChroma: 20 },
]

export const moodById = (id: MoodId) => MOODS.find((m) => m.id === id)!

/** How well a hue suits the room: echoing or setting off its main colour is favoured. */
function hueAffinity(hue: number, room: RoomProfile): number {
  if (!room.accent) return 1
  const g = gap(hue, room.accent.lch.h)
  return g < 40 ? 2.5 : g > 150 ? 2 : Math.abs(g - 120) < 20 ? 1.3 : 0.6
}

function weighted<T>(items: T[], weights: number[], rand: Rand): T {
  let r = rand() * weights.reduce((a, b) => a + b, 0)
  for (let i = 0; i < items.length; i++) { r -= weights[i]; if (r <= 0) return items[i] }
  return items[items.length - 1]
}

const SCHEME_FOR_RELATION = (hue: number | null, room: RoomProfile): Scheme => {
  if (hue === null || !room.accent) return 'neutral'
  const g = gap(hue, room.accent.lch.h)
  return g < 20 ? 'monochromatic' : g < 60 ? 'analogous' : g > 150 ? 'complementary' : 'triadic'
}

/** A Surprise me palette in a mood, still chosen to suit the room. */
export function moodPalette(catalog: Catalog, room: RoomProfile, moodId: MoodId, rand: Rand, avoid: Set<string>): Palette | null {
  const mood = moodById(moodId)
  const skip = new Set(avoid)
  const temps: Temperature[] = room.temperature === 'neutral' ? ['neutral', 'warm', 'cool'] : [room.temperature, 'neutral']
  for (let attempt = 0; attempt < 12; attempt++) {
    const center = weighted(mood.hues, mood.hues.map((h) => (h === null ? 1.2 : hueAffinity(h, room))), rand)
    const neutral = center === null
    const ref = neutral ? room.undertoneHue : center
    const [lo, hi] = mood.lrv
    const walls = pick(catalog, {
      hue: ref, hueTol: neutral ? 40 : mood.hueTol,
      cMin: neutral ? Math.min(mood.chroma[0], ref === null ? 0 : 1.5) : mood.chroma[0],
      cMax: neutral ? Math.min(mood.chroma[1], 8) : mood.chroma[1],
      cIdeal: neutral ? 3 : mood.chroma[0] + rand() * (mood.chroma[1] - mood.chroma[0]),
      lrvMin: lo, lrvMax: hi, lrvIdeal: lo + rand() * (hi - lo),
      temps: neutral ? temps : undefined,
    }, rand, skip, 8)
    if (!walls) continue
    if (checkFit(walls.lab, room)?.level === 'clash') { skip.add(walls.code); continue }
    // The door picks up the room's main colour when there is one, otherwise another of the mood's hues.
    const others = mood.doorHues ?? mood.hues.filter((h): h is number => h !== null && h !== center)
    const doorHue = room.accent && rand() < (mood.doorHues ? 0.35 : 0.6) ? room.accent.lch.h : others.length ? others[Math.floor(rand() * others.length)] : ref
    const scheme = SCHEME_FOR_RELATION(neutral ? null : walls.hue, room)
    const p = finish(catalog, scheme, walls, doorHue, mood.doorChroma, moodWhy(mood, walls, room), rand)
    return { ...p, id: `${mood.id}:${p.id}`, mood: mood.id }
  }
  return null
}

function moodWhy(mood: Mood, walls: CatalogColor, room: RoomProfile): string {
  const name = describeColor(walls.lab).name
  const a = room.accent
  if (a && walls.chroma >= 4) {
    const g = gap(walls.hue, a.lch.h)
    if (g < 40) return `${mood.label}: a ${name} that picks up the ${a.name} of ${sourceOf(a)}.`
    if (g > 150) return `${mood.label}: a ${name} that sets off the ${a.name} of ${sourceOf(a)}.`
  }
  const main = mainSource(room, walls.undertone.temperature)
  if (main && walls.undertone.temperature !== 'neutral') return `${mood.label}: a ${name} with the same ${walls.undertone.temperature} undertone as ${sourceOf(main)}.`
  return room.swatches.length ? `${mood.label}: a ${name} that sits easily with what's in your room.` : `${mood.label}: a ${name}. Add your floor or furniture and the ideas will suit them.`
}

// ---------------------------------------------------------------- locked colours

export type PaletteRole = 'walls' | 'trim' | 'ceiling' | 'door'
export const PALETTE_ROLES: PaletteRole[] = ['walls', 'trim', 'ceiling', 'door']
/** Colours the person locked: Surprise me and the suggestions keep these and change the rest. */
export type Locks = Partial<Record<PaletteRole, CatalogColor>>

export const hasLocks = (locks: Locks) => PALETTE_ROLES.some((r) => locks[r])

type Pairing = 'mono' | 'analog' | 'comp' | 'room' | 'neutral'
const PAIRINGS: Pairing[] = ['room', 'mono', 'analog', 'comp', 'neutral']
const PAIRING_SCHEME: Record<Pairing, Scheme> = { mono: 'monochromatic', analog: 'analogous', comp: 'complementary', room: 'analogous', neutral: 'neutral' }

/** Trim, ceiling and a door to go with walls the person locked, paired one of several ways. */
function pairWithWalls(catalog: Catalog, room: RoomProfile, walls: CatalogColor, how: Pairing, rand: Rand | null, avoid: Set<string>): Palette | null {
  const accent = room.accent
  if (how === 'room' && !accent) return null
  const colourful = walls.chroma >= 4
  if ((how === 'mono' || how === 'analog' || how === 'comp') && !colourful) {
    // A neutral wall has no hue to work from: echo the room instead, or ground it.
    if (how !== 'mono') return null
  }
  const trim = trimFor(catalog, walls, rand)
  const ceiling = ceilingFor(catalog, walls, trim)
  const side = rand && rand() < 0.5 ? -1 : 1
  const hue = how === 'room' ? accent!.lch.h
    : how === 'mono' ? (colourful ? walls.hue : null)
    : how === 'analog' ? wrap(walls.hue + side * 32)
    : how === 'comp' ? wrap(walls.hue + 180)
    : null
  const chroma = how === 'room' ? Math.min(accent!.lch.C, 24) : how === 'mono' ? Math.max(10, walls.chroma * 1.2) : how === 'neutral' ? 3 : 14
  let door: CatalogColor
  if (walls.lrv < 35) {
    // Dark walls: a light door, softly tinted, for contrast.
    door = pick(catalog, {
      hue, hueTol: hue === null ? 360 : 25, cMin: 0, cMax: hue === null ? 6 : 16, cIdeal: hue === null ? 2 : 8,
      lrvMin: Math.max(55, walls.lrv + 30), lrvMax: 90, lrvIdeal: rand ? 62 + rand() * 22 : 75,
    }, rand, new Set([walls.code, ...avoid])) ?? trim
  } else {
    door = doorFor(catalog, walls, trim, hue, chroma, rand, avoid)
  }
  const doorName = describeColor(door.lab).name
  const why = door === trim ? `Keeps ${walls.name} on the walls, with crisp ${trim.name} trim and door.`
    : how === 'room' ? `Keeps ${walls.name} on the walls, with a ${doorName} door that picks up the ${accent!.name} of ${sourceOf(accent!)}.`
    : how === 'mono' ? (colourful ? `Keeps ${walls.name} on the walls, with a deeper shade of it on the door.` : `Keeps ${walls.name} on the walls, with a ${doorName} door in the same undertone.`)
    : how === 'analog' ? `Keeps ${walls.name} on the walls, with a ${doorName} door from next door on the color wheel.`
    : how === 'comp' ? `Keeps ${walls.name} on the walls, with an opposite ${doorName} door for contrast.`
    : `Keeps ${walls.name} on the walls, with a deep ${doorName} door that grounds the room.`
  return { id: `lock:${how}:${walls.code}:${trim.code}:${door.code}`, scheme: PAIRING_SCHEME[how], walls, trim, ceiling, door, why }
}

/** Put the locked colours into a palette. */
function withLocks(p: Palette, locks: Locks): Palette {
  const out = { ...p }
  for (const r of PALETTE_ROLES) if (locks[r]) out[r] = locks[r]!
  out.id = PALETTE_ROLES.map((r) => out[r].code).join(':') + `:${p.scheme}:${p.mood ?? ''}`
  return out
}

/** Locked colours still need sensible partners: a ceiling at least as light as the walls, a door that stands out. */
function suitsLocks(p: Palette, locks: Locks): boolean {
  if (locks.ceiling && !locks.walls && p.walls.lrv > p.ceiling.lrv) return false
  if (locks.door && !locks.walls && p.door !== p.trim && Math.abs(p.walls.lrv - p.door.lrv) < 20) return false
  if (locks.trim && !locks.walls && Math.abs(p.walls.lrv - p.trim.lrv) < 6) return false
  return true
}

/**
 * Surprise me with locked colours: with the walls locked, a new trim, ceiling
 * and door to pair with them each tap; otherwise new walls (in the mood, if
 * one is chosen) that suit the locked colours.
 */
export function lockedSurprise(catalog: Catalog, room: RoomProfile, locks: Locks, rand: Rand, avoid: Set<string>, mood: MoodId | null, last?: Scheme): Palette | null {
  if (locks.walls) {
    for (let i = 0; i < 12; i++) {
      const how = PAIRINGS[Math.floor(rand() * PAIRINGS.length)]
      const p = pairWithWalls(catalog, room, locks.walls, how, rand, avoid)
      if (!p) continue
      const q = withLocks(p, locks)
      if (!avoid.has(q.door.code) || i > 8) return q
    }
    return null
  }
  let fallback: Palette | null = null
  for (let i = 0; i < 20; i++) {
    const p = (mood && moodPalette(catalog, room, mood, rand, avoid)) || surprisePalette(catalog, room, rand, avoid, last)
    if (!p) continue
    const q = withLocks(p, locks)
    if (suitsLocks(q, locks)) return q
    fallback ??= q
    avoid = new Set([...avoid, p.walls.code])
  }
  return fallback
}

/** The suggestions list with locked colours kept. */
export function lockedSuggestions(catalog: Catalog, room: RoomProfile, locks: Locks, base: Palette[]): Palette[] {
  if (!hasLocks(locks)) return base
  if (locks.walls) {
    const out: Palette[] = []
    for (const how of PAIRINGS) {
      const p = pairWithWalls(catalog, room, locks.walls, how, null, new Set(out.map((x) => x.door.code)))
      if (p && !out.some((x) => x.door.code === p.door.code)) out.push(withLocks(p, locks))
    }
    return out
  }
  const all = base.map((p) => withLocks(p, locks))
  const good = all.filter((p) => suitsLocks(p, locks))
  return good.length ? good : all
}

// ---------------------------------------------------------------- palette check

export type IssueKind = 'dark' | 'vivid' | 'clash'
export interface PaletteIssue {
  role: PaletteRole
  kind: IssueKind
  text: string
  /** The closest Behr colour without the problem, if there is one. */
  swap: CatalogColor | null
}
export type RoleColors = Partial<Record<PaletteRole, CatalogColor>>

const ROLE_WORD: Record<PaletteRole, string> = { walls: 'walls', trim: 'trim', ceiling: 'ceiling', door: 'door' }

/** The Behr colour closest to `c` (ΔE00) among those that pass `ok`. */
function closestWhere(catalog: Catalog, c: CatalogColor, ok: (x: CatalogColor) => boolean): CatalogColor | null {
  let best: CatalogColor | null = null, bd = Infinity
  for (const x of current(catalog)) {
    if (x.code === c.code || !ok(x)) continue
    const d = deltaE2000(c.lab, x.lab)
    if (d < bd) { bd = d; best = x }
  }
  return best
}

const opposite = (a: Temperature, b: Temperature) => (a === 'warm' && b === 'cool') || (a === 'cool' && b === 'warm')
const tinted = (c: CatalogColor) => c.chroma >= 2.5 && c.chroma < 15

/**
 * Checks a set of colours (the room's current scheme or a palette): walls too
 * dark to live with, colours too vivid for their surface, and undertones that
 * clash with each other or with the room's fixed elements. Each problem comes
 * with the closest Behr colour that doesn't have it.
 */
export function checkPalette(catalog: Catalog, room: RoomProfile, colors: RoleColors): PaletteIssue[] {
  const out: PaletteIssue[] = []
  const walls = colors.walls
  if (walls) {
    if (walls.lrv < 8) out.push({
      role: 'walls', kind: 'dark', text: `${walls.name} is very dark for walls (LRV ${walls.lrv}), so the room may feel closed in.`,
      swap: closestWhere(catalog, walls, (x) => x.lrv >= 12 && x.lrv <= 30),
    })
    if (walls.chroma > 40) out.push({
      role: 'walls', kind: 'vivid', text: `${walls.name} is very bright for a whole room and can tire the eye.`,
      swap: closestWhere(catalog, walls, (x) => x.chroma <= 28 && Math.abs(x.lrv - walls.lrv) <= 12),
    })
    const fit = checkFit(walls.lab, room)
    if (fit?.level === 'clash') out.push({
      role: 'walls', kind: 'clash', text: fit.text.replace(/^Its/, `${walls.name}'s`),
      swap: closestWhere(catalog, walls, (x) => Math.abs(x.lrv - walls.lrv) <= 8 && checkFit(x.lab, room)?.level === 'good'),
    })
  }
  for (const role of ['trim', 'ceiling'] as const) {
    const c = colors[role]
    if (!c) continue
    if (c.chroma > 15 && c.lrv > 50) out.push({
      role, kind: 'vivid', text: `${c.name} is quite colorful for the ${ROLE_WORD[role]}, which usually reads best as a soft white.`,
      swap: closestWhere(catalog, c, (x) => x.chroma <= 6 && x.lrv >= 75),
    })
    // A white whose undertone fights the walls'.
    if (walls && tinted(c) && tinted(walls) && opposite(c.undertone.temperature, walls.undertone.temperature)) out.push({
      role, kind: 'clash',
      text: `The ${c.undertone.temperature} ${c.undertone.hue} undertone of ${c.name} clashes with the ${walls.undertone.temperature} ${walls.undertone.hue} undertone of the walls.`,
      swap: closestWhere(catalog, c, (x) => Math.abs(x.lrv - c.lrv) <= 6 && x.chroma < 8 && (x.chroma < 1.5 || x.undertone.temperature === walls.undertone.temperature)),
    })
  }
  const door = colors.door
  if (door && door.chroma > 55) out.push({
    role: 'door', kind: 'vivid', text: `${door.name} is very bright, even for an accent.`,
    swap: closestWhere(catalog, door, (x) => x.chroma <= 40 && Math.abs(x.lrv - door.lrv) <= 10),
  })
  return out
}

// ---------------------------------------------------------------- neutral helper

/**
 * Behr whites and light neutrals, and darks, that go with the walls (or the
 * room when there are no walls yet): the same undertone, a similar hue, and a
 * spread of lightness so there's a choice.
 */
export function neutralsFor(catalog: Catalog, room: RoomProfile, walls?: CatalogColor): { lights: CatalogColor[]; darks: CatalogColor[]; why: string } {
  const temp: Temperature = walls ? walls.undertone.temperature : room.temperature
  const ref = walls && walls.chroma >= 1.5 ? walls.hue : room.undertoneHue ?? (temp === 'warm' ? 80 : temp === 'cool' ? 230 : null)
  const ok = (c: CatalogColor) => c.chroma < 1.5 || temp === 'neutral' || !opposite(c.undertone.temperature, temp)
  const score = (c: CatalogColor, idealC: number) => (ref !== null && c.chroma >= 1.5 ? gap(c.hue, ref) / 25 : 0) + Math.abs(c.chroma - idealC) / 2
  const best = (bands: [number, number][], maxC: number, idealC: number) => {
    const out: CatalogColor[] = []
    for (const [lo, hi] of bands) {
      let b: CatalogColor | null = null
      for (const c of current(catalog)) {
        if (c.lrv < lo || c.lrv >= hi || c.chroma >= maxC || !ok(c) || c.code === walls?.code || out.includes(c)) continue
        if (!b || score(c, idealC) < score(b, idealC)) b = c
      }
      if (b) out.push(b)
    }
    return out
  }
  const idealC = temp === 'warm' ? 3.5 : temp === 'cool' ? 2 : 1
  const lights = best([[88, 101], [82, 88], [76, 82], [70, 76]], 7, idealC)
  const darks = best([[3, 7], [7, 10], [10, 13], [13, 17]], 10, idealC + 1)
  const why = walls
    ? (temp === 'neutral' ? `True neutrals to go with ${walls.name}.` : `With the same ${temp} undertone as ${walls.name}.`)
    : temp === 'neutral' ? 'True neutrals that suit your room.' : `With the ${temp} undertone of your room.`
  return { lights, darks, why }
}
