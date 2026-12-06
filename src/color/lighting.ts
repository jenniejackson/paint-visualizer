/**
 * Simulated lighting: a quick preview of how the painted room might look at
 * other times of day. Each preset is a light colour (a colour temperature)
 * and a brightness, applied to the finished picture as per-channel gains in
 * linear light, relative to the light the photo was taken in.
 *
 * It's an approximation: real light also moves shadows and sun patches, which
 * a filter can't recreate. Photos taken at those times are the accurate way.
 */
import { luminance } from './srgb'
import type { Gains } from './whiteBalance'

export interface LightingPreset {
  id: string
  label: string
  /** Colour temperature in kelvin, or null for "as photographed". */
  kelvin: number | null
  /** Overall brightness relative to the photo (1 = unchanged). */
  exposure: number
  description: string
}

export const LIGHTING_PRESETS: LightingPreset[] = [
  { id: 'photo', label: 'As photographed', kelvin: null, exposure: 1, description: 'The light in your photo.' },
  { id: 'morning', label: 'Morning', kelvin: 5200, exposure: 0.95, description: 'Soft daylight, a touch warm.' },
  { id: 'overcast', label: 'Overcast', kelvin: 7200, exposure: 0.72, description: 'Cool, dimmer daylight.' },
  { id: 'golden', label: 'Golden hour', kelvin: 3400, exposure: 0.85, description: 'Low, warm late-afternoon sun.' },
  { id: 'lamp', label: 'Lamp light', kelvin: 2700, exposure: 0.55, description: 'Evening with warm-white bulbs.' },
]

/** Our eyes partly adjust to warm or cool light, so we apply only part of the full shift. */
export const ADAPTATION = 0.5

/** CIE xy chromaticity of daylight / Planckian light at `kelvin` (Kim et al. cubic fit, 1667–25000 K). */
export function kelvinToXy(kelvin: number): [number, number] {
  const T = Math.min(25000, Math.max(1667, kelvin))
  const t = 1e3 / T, t2 = t * t, t3 = t2 * t
  const x = T <= 4000 ? -0.2661239 * t3 - 0.234358 * t2 + 0.8776956 * t + 0.17991 : -3.0258469 * t3 + 2.1070379 * t2 + 0.2226347 * t + 0.24039
  const x2 = x * x, x3 = x2 * x
  const y = T <= 2222
    ? -1.1063814 * x3 - 1.3481102 * x2 + 2.18555832 * x - 0.20219683
    : T <= 4000
      ? -0.9549476 * x3 - 1.37418593 * x2 + 2.09137015 * x - 0.16748867
      : 3.081758 * x3 - 5.8733867 * x2 + 3.75112997 * x - 0.37001483
  return [x, y]
}

/** Linear sRGB of a white lit at `kelvin`, scaled to luminance 1. */
function whiteRgb(kelvin: number): [number, number, number] {
  const [x, y] = kelvinToXy(kelvin)
  const X = x / y, Y = 1, Z = (1 - x - y) / y
  const r = 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z
  const g = -0.969266 * X + 1.8760108 * Y + 0.041556 * Z
  const b = 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z
  const L = luminance(r, g, b)
  return [Math.max(0.01, r / L), Math.max(0.01, g / L), Math.max(0.01, b / L)]
}

/** Gains for a preset, relative to the photo's (white-balanced, ~6500 K) light. Null = no change. */
export function lightingGains(preset: LightingPreset, adaptation = ADAPTATION): Gains | null {
  if (preset.kelvin === null && preset.exposure === 1) return null
  const rgb: [number, number, number] = preset.kelvin === null ? [1, 1, 1] : whiteRgb(preset.kelvin)
  const ref = whiteRgb(6504)
  const g = rgb.map((c, i) => Math.pow(c / ref[i], adaptation)) as Gains
  // Keep brightness set by `exposure` alone, not by the tint.
  const L = luminance(g[0], g[1], g[2])
  return g.map((c) => (c / L) * preset.exposure) as Gains
}
