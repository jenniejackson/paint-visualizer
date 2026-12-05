/**
 * sRGB transfer functions.
 *
 * Colour corrections (white balance now, recolouring later) must happen in
 * *linear* light, because sRGB values are gamma-encoded: doubling an sRGB
 * value does not double the light. All functions here work on 0..1 floats.
 */

/** Decode one gamma-encoded sRGB channel (0..1) to linear light (0..1). */
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

/** Encode one linear-light channel (0..1) to gamma-encoded sRGB (0..1). */
export function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
}

/** Lookup table: 8-bit sRGB value -> linear light (0..1). */
export const SRGB8_TO_LINEAR: Float32Array = (() => {
  const t = new Float32Array(256)
  for (let i = 0; i < 256; i++) t[i] = srgbToLinear(i / 255)
  return t
})()

/** Relative luminance (Y) of a linear RGB triple, using Rec. 709 / sRGB primaries. */
export function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}
