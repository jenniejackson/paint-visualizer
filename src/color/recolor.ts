/**
 * Realistic recolouring: make a masked area look painted with a target colour
 * while keeping the photo's light, shadows and texture.
 *
 * How it works (per pixel, in CIELAB):
 *
 * 1. Lighting. The light falling on a wall is what we want to keep. In linear
 *    light a pixel's luminance is roughly reflectance × illumination, so the
 *    ratio of a pixel's luminance Y to the region's typical luminance Ȳ
 *    (geometric mean) describes its shading independent of the old paint.
 *    The new luminance is the target's Y times that ratio. This is the same as
 *    "shift L so the region's average matches the target's L, keep per-pixel
 *    variation", but the variation is scaled the way light really scales, which
 *    is what makes painting over a dark navy wall look believable: a shadow
 *    that was L 20 on a L 30 wall becomes about L 65 on a L 90 white, not L 80.
 * 2. Headroom. Anything brighter than average rolls off smoothly towards
 *    white instead of clipping, so light paints keep their highlights; very dark sources are damped a little
 *    because their noise would otherwise be amplified.
 * 3. Colour. The old a* and b* (chroma) is replaced with the target's, scaled by
 *    L'/L_target so shadows of a colour stay the same colour (not more
 *    saturated) and highlights don't turn neon.
 * 4. Sheen. Glossier finishes show slightly more contrast and a faint,
 *    desaturated highlight where the wall already catches light. Flat hides
 *    texture a little. Deliberately subtle.
 * 5. Scene light. A paint chip's colour is how it looks under bright, neutral
 *    light. In a photo the same paint is only as bright as the room's light and
 *    the camera's exposure allow, so a white chip rendered at full chip
 *    brightness glows. `sceneLight` estimates how bright a white surface
 *    actually is in this photo (from its brightest unclipped surfaces) and the
 *    colour of the light; paint is scaled to that exposure and takes on part of
 *    the light's tint, like the real surfaces around it.
 * 6. Blend through the (feathered) mask.
 */
import { SRGB8_TO_LINEAR, luminance } from './srgb'
import { hexToLab, labToRgb, rgbToLab, type Lab } from './lab'

export const SHEENS = ['flat', 'matte', 'eggshell', 'satin', 'semi-gloss', 'high-gloss'] as const
export type Sheen = (typeof SHEENS)[number]

export const SHEEN_LABELS: Record<Sheen, string> = {
  flat: 'Flat',
  matte: 'Matte',
  eggshell: 'Eggshell',
  satin: 'Satin',
  'semi-gloss': 'Semi-Gloss',
  'high-gloss': 'High-Gloss',
}

/** contrast: exponent on the shading ratio; spec: strength of the soft highlight. */
export const SHEEN_PARAMS: Record<Sheen, { contrast: number; spec: number }> = {
  flat: { contrast: 0.94, spec: 0 },
  matte: { contrast: 0.97, spec: 0 },
  eggshell: { contrast: 1, spec: 0.04 },
  satin: { contrast: 1.03, spec: 0.08 },
  'semi-gloss': { contrast: 1.07, spec: 0.14 },
  'high-gloss': { contrast: 1.12, spec: 0.22 },
}

// CIE constants (D65 white, as in lab.ts).
const XN = 0.95047, ZN = 1.08883
const EPS = 216 / 24389, KAPPA = 24389 / 27

/** Linear (0..1) → sRGB 8-bit, 4096-entry table. */
const LIN_TO_SRGB8: Uint8Array = (() => {
  const t = new Uint8Array(4096)
  for (let i = 0; i < 4096; i++) {
    const c = i / 4095
    t[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055))
  }
  return t
})()

const toSrgb8 = (c: number) => LIN_TO_SRGB8[c <= 0 ? 0 : c >= 1 ? 4095 : (c * 4095 + 0.5) | 0]
const yToL = (y: number) => (y > EPS ? 116 * Math.cbrt(y) - 16 : KAPPA * y)
const lToY = (L: number) => (L > KAPPA * EPS ? ((L + 16) / 116) ** 3 : L / KAPPA)

export interface RegionStats {
  /** Geometric-mean luminance (linear, 0..1) of the region, weighted by the mask. */
  meanY: number
  /** Total mask weight (pixels × coverage). 0 = empty mask. */
  weight: number
}

/**
 * Typical brightness of the masked area. With an empty mask, falls back to the
 * whole image so a first brush stroke still previews sensibly.
 */
export function regionStats(pixels: Uint8ClampedArray, mask: Uint8Array | null): RegionStats {
  let sum = 0, weight = 0
  const n = pixels.length / 4
  for (let i = 0; i < n; i++) {
    const w = mask ? mask[i] : 255
    if (!w) continue
    const p = i * 4
    const y = luminance(SRGB8_TO_LINEAR[pixels[p]], SRGB8_TO_LINEAR[pixels[p + 1]], SRGB8_TO_LINEAR[pixels[p + 2]])
    sum += w * Math.log(Math.max(y, 1e-4))
    weight += w
  }
  if (!weight) return mask ? { ...regionStats(pixels, null), weight: 0 } : { meanY: 0.18, weight: 0 }
  return { meanY: Math.exp(sum / weight), weight: weight / 255 }
}

/** How a white surface looks in this photo. */
export interface SceneLight {
  /** Paint brightness scale for this photo's exposure (1 = chip brightness). */
  exposure: number
  /** Per-channel tint of the room's light, luminance-normalised (1,1,1 = neutral). */
  tint: [number, number, number]
}

export const NEUTRAL_SCENE: SceneLight = { exposure: 1, tint: [1, 1, 1] }

/** Luminance of a typical white painted surface under full light (about L* 94). */
const WHITE_SURFACE_Y = 0.85
/** Never darken paint below this share of chip brightness (very dark photos are usually lit by a lamp or window that the paint would also catch). */
const MIN_EXPOSURE = 0.5
/** How much of the room light's tint the paint takes on, and how strong a tint can be. */
const TINT_STRENGTH = 0.6
const MAX_TINT = 0.12

/**
 * Estimate the photo's white level and light colour from its brightest surfaces
 * that aren't blown out (windows and lamps usually clip, so they're skipped).
 */
export function sceneLight(pixels: Uint8ClampedArray): SceneLight {
  const BINS = 1024
  const hist = new Uint32Array(BINS)
  const n = pixels.length / 4
  const step = n > 400_000 ? 3 : 1
  let count = 0
  for (let i = 0; i < n; i += step) {
    const p = i * 4
    const r = pixels[p], g = pixels[p + 1], b = pixels[p + 2]
    if (r >= 250 || g >= 250 || b >= 250) continue
    const y = luminance(SRGB8_TO_LINEAR[r], SRGB8_TO_LINEAR[g], SRGB8_TO_LINEAR[b])
    hist[Math.min(BINS - 1, (y * BINS) | 0)]++
    count++
  }
  if (count < 100) return NEUTRAL_SCENE
  const binAt = (q: number) => {
    let acc = 0
    for (let k = 0; k < BINS; k++) { acc += hist[k]; if (acc >= q * count) return k }
    return BINS - 1
  }
  const lo = binAt(0.95), mid = binAt(0.97), hi = binAt(0.995)
  const white = (mid + 0.5) / BINS
  // Light colour: average of the bright band, normalised to luminance 1.
  let sr = 0, sg = 0, sb = 0, m = 0
  for (let i = 0; i < n; i += step) {
    const p = i * 4
    const r = pixels[p], g = pixels[p + 1], b = pixels[p + 2]
    if (r >= 250 || g >= 250 || b >= 250) continue
    const lr = SRGB8_TO_LINEAR[r], lg = SRGB8_TO_LINEAR[g], lb = SRGB8_TO_LINEAR[b]
    const k = (luminance(lr, lg, lb) * BINS) | 0
    if (k < lo || k > hi) continue
    sr += lr; sg += lg; sb += lb; m++
  }
  let tint: [number, number, number] = [1, 1, 1]
  if (m > 0) {
    const Y = luminance(sr, sg, sb) / m
    if (Y > 1e-4) {
      const t = (c: number) => {
        const raw = c / m / Y
        const v = 1 + (raw - 1) * TINT_STRENGTH
        return Math.min(1 + MAX_TINT, Math.max(1 - MAX_TINT, v))
      }
      const r = t(sr), g = t(sg), b = t(sb)
      const norm = luminance(r, g, b)
      tint = [r / norm, g / norm, b / norm]
    }
  }
  return { exposure: Math.min(1, Math.max(MIN_EXPOSURE, white / WHITE_SURFACE_Y)), tint }
}

export interface RecolorParams {
  target: Lab
  sheen: Sheen
  stats: RegionStats
  /** The photo's light (default: chip brightness, neutral light). */
  scene?: SceneLight
}

/** Precomputed constants for the per-pixel loop. */
function prepare({ target, sheen, stats, scene = NEUTRAL_SCENE }: RecolorParams) {
  const { contrast, spec } = SHEEN_PARAMS[sheen]
  const k = scene.exposure
  // The paint's typical brightness in this photo: the chip's, scaled to the photo's exposure.
  const Yt = lToY(Math.max(0.5, target.L)) * k
  const Lt = yToL(Yt)
  // Very dark sources: their shading ratios are noisy; damp them a little.
  const damp = stats.meanY < 0.03 ? 0.85 : stats.meanY < 0.06 ? 0.93 : 1
  // Highlights approach (never reach) this luminance, so they keep some detail.
  // It follows the exposure, so a white in a dim photo doesn't glow.
  const Ymax = Math.min(1, Math.max(Math.min(0.97, k * 1.1), Yt + 0.02))
  const [tr, tg, tb] = scene.tint
  return { Lt, Yt, Ymax, at: target.a, bt: target.b, gamma: contrast * damp, spec, invMean: 1 / Math.max(stats.meanY, 1e-4), tr, tg, tb }
}

/**
 * Recolour pixels. Reads shading from `source`, blends the paint into `out`
 * through `mask` (0..255). `out` may be the same array as `source`.
 * `mask` null = recolour every pixel fully (used for the live brush preview).
 * Optional `rect` limits the work to a bounding box. With `transparent`,
 * `out` is a see-through layer: paint is composited "over" it using alpha
 * instead of being blended into opaque pixels.
 */
export function recolorInto(
  source: Uint8ClampedArray,
  out: Uint8ClampedArray,
  width: number,
  mask: Uint8Array | null,
  params: RecolorParams,
  rect?: { x0: number; y0: number; x1: number; y1: number },
  transparent = false,
): void {
  const { Lt, Yt, Ymax, at, bt, gamma, spec, invMean, tr, tg, tb } = prepare(params)
  const room = Ymax - Yt
  const height = source.length / 4 / width
  const x0 = rect?.x0 ?? 0, x1 = rect?.x1 ?? width, y0 = rect?.y0 ?? 0, y1 = rect?.y1 ?? height
  const flatGamma = Math.abs(gamma - 1) < 1e-6
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * width + x
      const m = mask ? mask[i] : 255
      if (!m) continue
      const p = i * 4
      const Y = luminance(SRGB8_TO_LINEAR[source[p]], SRGB8_TO_LINEAR[source[p + 1]], SRGB8_TO_LINEAR[source[p + 2]])
      let ratio = Y * invMean
      ratio = ratio < 0.02 ? 0.02 : ratio > 8 ? 8 : ratio
      let shade = flatGamma ? ratio : Math.pow(ratio, gamma)
      let hi = 0
      if (spec > 0 && ratio > 1.08) {
        hi = Math.min(1, (ratio - 1.08) / 0.8)
        shade += spec * hi * hi
      }
      // Brighter than average: roll off smoothly towards Ymax instead of clipping.
      const Yn = shade <= 1 ? Yt * shade : Yt + room * (1 - Math.exp((-Yt * (shade - 1)) / room))
      const L = yToL(Yn)
      let s = L / Lt
      if (s > 1.1) s = 1.1
      s *= 1 - 0.6 * spec * hi
      // Lab → XYZ → linear sRGB
      const fy = (L + 16) / 116
      const fx = fy + (at * s) / 500
      const fz = fy - (bt * s) / 200
      const X = (fx ** 3 > EPS ? fx ** 3 : (116 * fx - 16) / KAPPA) * XN
      const Z = (fz ** 3 > EPS ? fz ** 3 : (116 * fz - 16) / KAPPA) * ZN
      const r = toSrgb8((3.2404542 * X - 1.5371385 * Yn - 0.4985314 * Z) * tr)
      const g = toSrgb8((-0.969266 * X + 1.8760108 * Yn + 0.041556 * Z) * tg)
      const b = toSrgb8((0.0556434 * X - 0.2040259 * Yn + 1.0572252 * Z) * tb)
      if (m === 255) {
        out[p] = r; out[p + 1] = g; out[p + 2] = b
      } else if (transparent) {
        const a = m / 255, A = out[p + 3] / 255, oa = a + A * (1 - a)
        const k = (A * (1 - a)) / oa, j = a / oa
        out[p] = out[p] * k + r * j
        out[p + 1] = out[p + 1] * k + g * j
        out[p + 2] = out[p + 2] * k + b * j
        out[p + 3] = oa * 255
        continue
      } else {
        const a = m / 255, k = 1 - a
        out[p] = out[p] * k + r * a
        out[p + 1] = out[p + 1] * k + g * a
        out[p + 2] = out[p + 2] * k + b * a
      }
      out[p + 3] = 255
    }
  }
}

export function targetLab(hex: string): Lab {
  return hexToLab(hex)
}

/**
 * The paint colour that would look like `rgb` in this photo: the inverse of how
 * paint is rendered (step 5 above). A wall photographed in a dim room reads darker
 * than its paint chip, so matching the raw photo colour picks paints that are too
 * dark; this undoes the photo's exposure and the light's tint first.
 * Hue and colourfulness (a, b) are kept; only lightness is lifted back to chip level.
 */
export function paintFromPhoto(rgb: [number, number, number], scene: SceneLight): [number, number, number] {
  const lin = rgb.map((v, i) => SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(v)))] / scene.tint[i]) as [number, number, number]
  const toByte = (c: number) => Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055))
  const lab = rgbToLab(lin.map((c) => toByte(Math.max(0, Math.min(1, c)))) as [number, number, number])
  const Y = Math.min(1, lToY(lab.L) / scene.exposure)
  return labToRgb({ L: yToL(Y), a: lab.a, b: lab.b })
}
