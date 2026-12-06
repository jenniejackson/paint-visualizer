/**
 * Making a room's photos look like one set in the final room view: each
 * photo's overall brightness and color cast are moved most of the way toward
 * the room's average, with per-channel gains in linear light (like white
 * balance). Stats come from the unpainted photo so the paint colours don't
 * sway them. Pure; tested in tests/straighten.test.ts.
 */
import { SRGB8_TO_LINEAR, luminance } from '../color/srgb'
import type { Gains } from '../color/whiteBalance'

export interface PhotoStats {
  /** Log-average luminance (robust to a few bright windows). */
  logLum: number
  /** Average colour relative to luminance (r/Y, g/Y, b/Y). */
  tint: [number, number, number]
}

/** How far to move toward the room's average (1 = all the way). */
const STRENGTH = { light: 0.8, tint: 0.6 }
/** Limits: brightness change, and colour change on any channel. */
const LIGHT = [0.67, 1.5], TINT = [0.8, 1.25]
const clamp = (v: number, [lo, hi]: number[]) => Math.min(hi, Math.max(lo, v))

export function photoStats(rgba: Uint8ClampedArray, step = 4): PhotoStats {
  let logSum = 0, n = 0, sr = 0, sg = 0, sb = 0
  for (let i = 0; i < rgba.length; i += 4 * step) {
    const r8 = rgba[i], g8 = rgba[i + 1], b8 = rgba[i + 2]
    // Clipped highlights (windows, lamps) and near-black don't say much about the room's light.
    if (r8 > 250 || g8 > 250 || b8 > 250 || (r8 < 6 && g8 < 6 && b8 < 6)) continue
    const r = SRGB8_TO_LINEAR[r8], g = SRGB8_TO_LINEAR[g8], b = SRGB8_TO_LINEAR[b8]
    logSum += Math.log(luminance(r, g, b) + 1e-4)
    sr += r; sg += g; sb += b
    n++
  }
  if (!n) return { logLum: Math.log(0.18), tint: [1, 1, 1] }
  const y = luminance(sr, sg, sb) || 1
  return { logLum: logSum / n, tint: [sr / y, sg / y, sb / y] }
}

/** Gains for each photo so the set matches; one photo (or none) gets no change. */
export function matchGains(stats: PhotoStats[]): Gains[] {
  if (stats.length < 2) return stats.map(() => [1, 1, 1])
  const target = stats.reduce((s, x) => s + x.logLum, 0) / stats.length
  const avgTint = [0, 1, 2].map((c) => Math.exp(stats.reduce((s, x) => s + Math.log(x.tint[c]), 0) / stats.length))
  return stats.map((s) => {
    const light = clamp(Math.exp((target - s.logLum) * STRENGTH.light), LIGHT)
    const tint = [0, 1, 2].map((c) => clamp(Math.pow(avgTint[c] / s.tint[c], STRENGTH.tint), TINT))
    // Keep the tint change from altering brightness; brightness is the `light` part.
    const y = luminance(tint[0], tint[1], tint[2]) || 1
    return tint.map((t) => (t / y) * light) as Gains
  })
}
