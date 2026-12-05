import { describe, expect, it } from 'vitest'
import { linearToSrgb, srgbToLinear, SRGB8_TO_LINEAR, luminance } from '../src/color/srgb'
import { applyGains, gainLut, gainsFromSample, gainsToNeutralize, grayWorldGains, MAX_GAIN, type RGBAImage } from '../src/color/whiteBalance'

function solid(w: number, h: number, rgb: [number, number, number]): RGBAImage {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; data[i + 3] = 255
  }
  return { width: w, height: h, data }
}

describe('sRGB transfer', () => {
  it('round-trips', () => {
    for (let v = 0; v <= 1; v += 0.05) expect(linearToSrgb(srgbToLinear(v))).toBeCloseTo(v, 6)
  })
  it('matches reference points', () => {
    expect(srgbToLinear(0.5)).toBeCloseTo(0.21404, 4)
    expect(SRGB8_TO_LINEAR[255]).toBeCloseTo(1, 6)
    expect(SRGB8_TO_LINEAR[0]).toBe(0)
  })
})

describe('white balance', () => {
  it('neutralizes a tinted sample and keeps its luminance', () => {
    const [r, g, b] = [0.6, 0.5, 0.35]
    const gains = gainsToNeutralize(r, g, b)
    const out = [r * gains[0], g * gains[1], b * gains[2]]
    expect(out[0]).toBeCloseTo(out[1], 6)
    expect(out[1]).toBeCloseTo(out[2], 6)
    expect(luminance(out[0], out[1], out[2])).toBeCloseTo(luminance(r, g, b), 6)
  })

  it('turns a warm-lit white wall neutral when applied to pixels', () => {
    const img = solid(20, 20, [235, 215, 180]) // white wall under warm bulbs
    const res = gainsFromSample(img, 10, 10)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const out = applyGains(img.data, res.gains)
    expect(Math.abs(out[0] - out[1])).toBeLessThanOrEqual(1)
    expect(Math.abs(out[1] - out[2])).toBeLessThanOrEqual(1)
  })

  it('rejects dark, clipped and colorful samples', () => {
    expect(gainsFromSample(solid(9, 9, [10, 10, 12]), 4, 4)).toEqual({ ok: false, reason: 'too-dark' })
    expect(gainsFromSample(solid(9, 9, [255, 255, 255]), 4, 4)).toEqual({ ok: false, reason: 'clipped' })
    expect(gainsFromSample(solid(9, 9, [200, 40, 30]), 4, 4)).toEqual({ ok: false, reason: 'too-colorful' })
    expect(gainsFromSample(solid(9, 9, [200, 200, 200]), -50, -50)).toEqual({ ok: false, reason: 'empty' })
  })

  it('handles samples at the image edge', () => {
    const res = gainsFromSample(solid(9, 9, [180, 180, 200]), 0, 0)
    expect(res.ok).toBe(true)
  })

  it('gray-world gives identity on a neutral image and corrects a cast', () => {
    const neutral = grayWorldGains(solid(8, 8, [128, 128, 128]), 1)
    neutral.forEach((g) => expect(g).toBeCloseTo(1, 5))
    const blue = grayWorldGains(solid(8, 8, [110, 128, 160]), 1)
    expect(blue[0]).toBeGreaterThan(1)
    expect(blue[2]).toBeLessThan(1)
  })

  it('clamps extreme gains', () => {
    const g = gainsToNeutralize(0.9, 0.05, 0.05)
    g.forEach((x) => expect(x).toBeLessThanOrEqual(MAX_GAIN))
  })

  it('identity LUT is a no-op and alpha is preserved', () => {
    const lut = gainLut(1)
    for (let i = 0; i < 256; i++) expect(lut[i]).toBe(i)
    const src = new Uint8ClampedArray([10, 20, 30, 77])
    expect([...applyGains(src, [1, 1, 1])]).toEqual([10, 20, 30, 77])
  })
})
