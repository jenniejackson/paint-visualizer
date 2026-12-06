/**
 * Hex ↔ sRGB ↔ CIE XYZ (D65) ↔ CIELAB ↔ LCh.
 *
 * Lab is the space we use to compare colours (ΔE00) and, from milestone 3,
 * to recolour walls. Reference white is D65, matching sRGB, so no chromatic
 * adaptation is needed. Matrices are the IEC 61966-2-1 sRGB ones.
 */
import { clamp01, linearToSrgb, srgbToLinear } from './srgb'

export interface Lab { L: number; a: number; b: number }
export interface LCh { L: number; C: number; h: number }
export type RGB8 = [number, number, number]

/** D65 white in XYZ, Y = 1. */
const XN = 0.95047, YN = 1, ZN = 1.08883
const EPS = 216 / 24389
const KAPPA = 24389 / 27

/** Parse "#abc", "abc", "#aabbcc" or "aabbcc" (case-insensitive). Returns null if invalid. */
export function parseHex(input: string): RGB8 | null {
  let s = input.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(s)) s = s.split('').map((c) => c + c).join('')
  if (!/^[0-9a-f]{6}$/i.test(s)) return null
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)]
}

export function rgbToHex([r, g, b]: RGB8): string {
  const h = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')
  return `#${h(r)}${h(g)}${h(b)}`
}

export function rgbToXyz([r, g, b]: RGB8): [number, number, number] {
  const R = srgbToLinear(r / 255), G = srgbToLinear(g / 255), B = srgbToLinear(b / 255)
  return [
    0.4124564 * R + 0.3575761 * G + 0.1804375 * B,
    0.2126729 * R + 0.7151522 * G + 0.072175 * B,
    0.0193339 * R + 0.119192 * G + 0.9503041 * B,
  ]
}

export function xyzToRgb([x, y, z]: [number, number, number]): RGB8 {
  const R = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z
  const G = -0.969266 * x + 1.8760108 * y + 0.041556 * z
  const B = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z
  return [R, G, B].map((c) => Math.round(255 * linearToSrgb(clamp01(c)))) as RGB8
}

const f = (t: number) => (t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116)
const finv = (t: number) => (t ** 3 > EPS ? t ** 3 : (116 * t - 16) / KAPPA)

export function xyzToLab([x, y, z]: [number, number, number]): Lab {
  const fx = f(x / XN), fy = f(y / YN), fz = f(z / ZN)
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) }
}

export function labToXyz({ L, a, b }: Lab): [number, number, number] {
  const fy = (L + 16) / 116
  const fx = fy + a / 500
  const fz = fy - b / 200
  const yr = L > KAPPA * EPS ? fy ** 3 : L / KAPPA
  return [finv(fx) * XN, yr * YN, finv(fz) * ZN]
}

export const rgbToLab = (rgb: RGB8): Lab => xyzToLab(rgbToXyz(rgb))
export const labToRgb = (lab: Lab): RGB8 => xyzToRgb(labToXyz(lab))

/** Lab for a hex string; throws on invalid input (catalogue data is validated at build time). */
export function hexToLab(hex: string): Lab {
  const rgb = parseHex(hex)
  if (!rgb) throw new Error(`Invalid hex colour: ${hex}`)
  return rgbToLab(rgb)
}

export function labToLch({ L, a, b }: Lab): LCh {
  const h = (Math.atan2(b, a) * 180) / Math.PI
  return { L, C: Math.hypot(a, b), h: h < 0 ? h + 360 : h }
}

export function lchToLab({ L, C, h }: LCh): Lab {
  const r = (h * Math.PI) / 180
  return { L, a: C * Math.cos(r), b: C * Math.sin(r) }
}
