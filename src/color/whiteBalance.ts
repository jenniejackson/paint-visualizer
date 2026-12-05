/**
 * White balance correction.
 *
 * A correction is three per-channel gains applied in linear light
 * (a von Kries-style diagonal transform in camera RGB). Gains are normalised
 * so a neutral reference keeps its luminance: the photo is re-tinted but not
 * brightened or darkened overall.
 *
 * - `gainsFromSample`: the user taps something that should be white/gray.
 * - `grayWorldGains`: assumes the average of the scene is neutral gray.
 * - `applyGains`: produces the corrected pixels via per-channel lookup tables.
 */
import { SRGB8_TO_LINEAR, clamp01, linearToSrgb, luminance } from './srgb'

export type Gains = [number, number, number]

export const IDENTITY_GAINS: Gains = [1, 1, 1]

/** Strongest correction we allow on any channel, to avoid garish results. */
export const MAX_GAIN = 2.5
export const MIN_GAIN = 1 / MAX_GAIN

export interface RGBAImage {
  width: number
  height: number
  data: Uint8ClampedArray
}

export type SampleResult =
  | { ok: true; gains: Gains; mean: [number, number, number] }
  | { ok: false; reason: 'too-dark' | 'clipped' | 'too-colorful' | 'empty' }

function clampGain(g: number): number {
  return Math.min(MAX_GAIN, Math.max(MIN_GAIN, g))
}

/** Gains that turn the linear colour (r, g, b) into a neutral gray of the same luminance. */
export function gainsToNeutralize(r: number, g: number, b: number): Gains {
  const y = luminance(r, g, b)
  return [clampGain(y / r), clampGain(y / g), clampGain(y / b)]
}

/**
 * Average the pixels in a square of `radius` around (x, y) (image pixels) and
 * compute gains that make that area neutral.
 *
 * Rejects samples that are too dark (noisy), clipped (blown-out highlights
 * have lost their colour) or so colourful they can't be white/gray paint.
 */
export function gainsFromSample(img: RGBAImage, x: number, y: number, radius = 4): SampleResult {
  const cx = Math.round(x)
  const cy = Math.round(y)
  let sr = 0, sg = 0, sb = 0, n = 0, clipped = 0
  for (let yy = cy - radius; yy <= cy + radius; yy++) {
    if (yy < 0 || yy >= img.height) continue
    for (let xx = cx - radius; xx <= cx + radius; xx++) {
      if (xx < 0 || xx >= img.width) continue
      const i = (yy * img.width + xx) * 4
      const r8 = img.data[i], g8 = img.data[i + 1], b8 = img.data[i + 2]
      if (r8 >= 254 || g8 >= 254 || b8 >= 254) clipped++
      sr += SRGB8_TO_LINEAR[r8]
      sg += SRGB8_TO_LINEAR[g8]
      sb += SRGB8_TO_LINEAR[b8]
      n++
    }
  }
  if (n === 0) return { ok: false, reason: 'empty' }
  if (clipped / n > 0.5) return { ok: false, reason: 'clipped' }
  const r = sr / n, g = sg / n, b = sb / n
  // ~sRGB 30/255: below this, sensor noise dominates the colour.
  if (luminance(r, g, b) < 0.013) return { ok: false, reason: 'too-dark' }
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  // Paint whites/grays under even strongly tinted light rarely exceed this.
  if (min <= 0 || max / min > 4) return { ok: false, reason: 'too-colorful' }
  return { ok: true, gains: gainsToNeutralize(r, g, b), mean: [r, g, b] }
}

/**
 * Gray-world estimate: the average colour of the scene is assumed neutral.
 * Very dark and clipped pixels are ignored; `step` subsamples for speed.
 */
export function grayWorldGains(img: RGBAImage, step = 4): Gains {
  let sr = 0, sg = 0, sb = 0, n = 0
  const { data } = img
  const stride = 4 * Math.max(1, step)
  for (let i = 0; i < data.length; i += stride) {
    const r8 = data[i], g8 = data[i + 1], b8 = data[i + 2]
    if (r8 >= 250 || g8 >= 250 || b8 >= 250) continue
    if (r8 + g8 + b8 < 30) continue
    sr += SRGB8_TO_LINEAR[r8]
    sg += SRGB8_TO_LINEAR[g8]
    sb += SRGB8_TO_LINEAR[b8]
    n++
  }
  if (n === 0) return [...IDENTITY_GAINS]
  return gainsToNeutralize(sr / n, sg / n, sb / n)
}

/** Build an 8-bit -> 8-bit lookup table for one channel gain (applied in linear light). */
export function gainLut(gain: number): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256)
  for (let i = 0; i < 256; i++) {
    lut[i] = Math.round(linearToSrgb(clamp01(SRGB8_TO_LINEAR[i] * gain)) * 255)
  }
  return lut
}

/**
 * Apply gains, writing into `out` (may be the same array as `src`).
 * Alpha is copied unchanged.
 */
export function applyGains(src: Uint8ClampedArray, gains: Gains, out: Uint8ClampedArray = new Uint8ClampedArray(src.length)): Uint8ClampedArray {
  const lr = gainLut(gains[0]), lg = gainLut(gains[1]), lb = gainLut(gains[2])
  for (let i = 0; i < src.length; i += 4) {
    out[i] = lr[src[i]]
    out[i + 1] = lg[src[i + 1]]
    out[i + 2] = lb[src[i + 2]]
    out[i + 3] = src[i + 3]
  }
  return out
}

export function isIdentity(g: Gains, eps = 1e-3): boolean {
  return Math.abs(g[0] - 1) < eps && Math.abs(g[1] - 1) < eps && Math.abs(g[2] - 1) < eps
}
