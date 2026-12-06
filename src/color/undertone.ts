/**
 * Undertone and colour temperature, from CIELAB/LCh.
 *
 * Used for Behr paint colours now and, in the harmony milestone, for colours
 * extracted from furnishings (floors, tile, sofas), so the same words describe both.
 *
 * - Hue angle (h, LCh) gives the undertone family: a greige at h≈80 leans yellow,
 *   a gray at h≈190 leans blue-green.
 * - Chroma (C) says how strong it is. Near-neutrals (whites, grays, greiges) are
 *   exactly where undertone matters most, so even small chroma counts; below
 *   C ≈ 1.5 the eye sees no cast at all.
 * - Temperature follows the usual designer split: reds, oranges, yellows and
 *   yellow-greens read warm; blue-greens, blues and violets read cool; mid greens
 *   and magenta-pinks sit in between, so they're called neutral.
 */
import { labToLch, type Lab } from './lab'

export type Temperature = 'warm' | 'cool' | 'neutral'
export type UndertoneHue = 'red' | 'pink' | 'orange' | 'yellow' | 'yellow-green' | 'green' | 'blue-green' | 'blue' | 'violet' | 'magenta'
export type Strength = 'none' | 'slight' | 'clear' | 'strong'

export interface Undertone {
  temperature: Temperature
  /** `null` for true neutrals with no visible cast. */
  hue: UndertoneHue | null
  strength: Strength
  /** Plain-language label, e.g. "Warm, yellow undertone". */
  label: string
}

/** Below this chroma a colour has no visible cast (true white, gray or black). */
export const NO_CAST_CHROMA = 1.5
/** Below this the cast is subtle: "slight". */
export const SLIGHT_CHROMA = 4
/** At or above this the colour is a colour, not a neutral: "Warm red" rather than "red undertone". */
export const STRONG_CHROMA = 20

/** Hue ranges (LCh degrees, start inclusive), checked in order. */
const HUES: { from: number; to: number; hue: UndertoneHue; temp: Temperature }[] = [
  { from: 0, to: 35, hue: 'red', temp: 'warm' },
  { from: 35, to: 70, hue: 'orange', temp: 'warm' },
  { from: 70, to: 112, hue: 'yellow', temp: 'warm' },
  { from: 112, to: 130, hue: 'yellow-green', temp: 'warm' },
  { from: 130, to: 160, hue: 'green', temp: 'neutral' },
  { from: 160, to: 230, hue: 'blue-green', temp: 'cool' },
  { from: 230, to: 290, hue: 'blue', temp: 'cool' },
  { from: 290, to: 320, hue: 'violet', temp: 'cool' },
  { from: 320, to: 345, hue: 'magenta', temp: 'neutral' },
  { from: 345, to: 360, hue: 'red', temp: 'warm' },
]

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

export function classifyUndertone(lab: Lab): Undertone {
  const { L, C, h } = labToLch(lab)
  if (C < NO_CAST_CHROMA) {
    return { temperature: 'neutral', hue: null, strength: 'none', label: 'Neutral, no undertone' }
  }
  const band = HUES.find((b) => h >= b.from && h < b.to) ?? HUES[0]
  // Light, soft reds read as pink.
  const hue: UndertoneHue = band.hue === 'red' && L >= 60 && C < STRONG_CHROMA * 1.5 ? 'pink' : band.hue
  const temperature = band.temp
  const strength: Strength = C < SLIGHT_CHROMA ? 'slight' : C < STRONG_CHROMA ? 'clear' : 'strong'
  const label =
    strength === 'strong'
      ? `${cap(temperature)} ${hue}`
      : `${cap(temperature)}, ${strength === 'slight' ? 'slight ' : ''}${hue} undertone`
  return { temperature, hue, strength, label }
}

/*
 * Warmer and cooler versions *within* a hue family.
 *
 * Absolute temperature calls every blue cool, but people (and paint companies)
 * also talk about warm blues and cool reds: a colour is warmer than the rest of
 * its family when its hue leans toward the warm side of the wheel. Interior-paint
 * usage, which this follows:
 *   - Reds: warmer lean orange, cooler lean pink/crimson (toward blue).
 *   - Oranges: warmer lean red, cooler lean yellow.
 *   - Yellows: warmer lean orange/gold, cooler lean green/lemon.
 *   - Greens: warmer lean yellow (olive, sage), cooler lean blue (mint, teal).
 *   - Blues: warmer lean green/teal (Sherwin-Williams' "warm blues"), cooler lean violet.
 *   - Purples: warmer lean red (plum, berry), cooler lean blue (lavender, periwinkle).
 */
export type HueFamily = 'Red' | 'Orange' | 'Yellow' | 'Green' | 'Blue' | 'Purple'
export type Lean = 'warmer' | 'middle' | 'cooler'

/** +1 if increasing hue angle moves toward the warm side for this family, -1 if decreasing does. */
const WARM_DIRECTION: Record<HueFamily, 1 | -1> = { Red: 1, Orange: -1, Yellow: -1, Green: -1, Blue: -1, Purple: 1 }
/** What a colour leans toward on each side, for labels. */
const LEAN_TOWARD: Record<HueFamily, { warmer: string; cooler: string }> = {
  Red: { warmer: 'orange', cooler: 'pink' },
  Orange: { warmer: 'red', cooler: 'yellow' },
  Yellow: { warmer: 'gold', cooler: 'green' },
  Green: { warmer: 'yellow', cooler: 'blue' },
  Blue: { warmer: 'green', cooler: 'violet' },
  Purple: { warmer: 'red', cooler: 'blue' },
}
/** Hue difference (degrees) from the family's centre that counts as a lean. */
export const LEAN_DEGREES = 5

export const isHueFamily = (f: string): f is HueFamily => f in WARM_DIRECTION

/** Signed hue difference b − a in degrees, in (−180, 180]. */
export function hueDiff(a: number, b: number): number {
  const d = (((b - a) % 360) + 540) % 360 - 180
  return d === -180 ? 180 : d
}

/** Circular mean of hue angles (degrees). */
export function meanHue(hues: number[]): number {
  let x = 0, y = 0
  for (const h of hues) { x += Math.cos((h * Math.PI) / 180); y += Math.sin((h * Math.PI) / 180) }
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

export interface FamilyLean {
  lean: Lean
  /** Degrees toward the warm side (negative: toward the cool side). */
  degrees: number
  /** e.g. "Warmer blue, leans green" / "Classic blue". */
  label: string
}

export function familyLean(lab: Lab, family: HueFamily, familyCenterHue: number): FamilyLean {
  const { C, h } = labToLch(lab)
  const name = family.toLowerCase()
  if (C < NO_CAST_CHROMA) return { lean: 'middle', degrees: 0, label: `Classic ${name}` }
  const degrees = WARM_DIRECTION[family] * hueDiff(familyCenterHue, h)
  if (degrees > LEAN_DEGREES) return { lean: 'warmer', degrees, label: `Warmer ${name}, leans ${LEAN_TOWARD[family].warmer}` }
  if (degrees < -LEAN_DEGREES) return { lean: 'cooler', degrees, label: `Cooler ${name}, leans ${LEAN_TOWARD[family].cooler}` }
  return { lean: 'middle', degrees, label: `Classic ${name}` }
}
