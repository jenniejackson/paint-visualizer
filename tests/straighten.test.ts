import { describe, expect, it } from 'vitest'
import { cropZoom, estimateStraighten, findLines, isStraight, sourcePoint, warpImage, type Gray, type Straighten } from '../src/schemes/straighten'
import { matchGains, photoStats } from '../src/schemes/matchPhotos'

/** A gray "room" whose upright door frames / wall corners at `xs` were photographed with `s`. */
function photo(s: Straighten, w = 480, h = 360, xs = [-0.7, -0.45, -0.1, 0.3, 0.6], levels: number[] = []): Gray {
  const data = new Float32Array(w * h).fill(110)
  const L = Math.max(w, h) / 2
  const mark = (x: number, y: number) => {
    const px = Math.round(x * L + w / 2), py = Math.round(y * L + h / 2)
    for (let d = -1; d <= 1; d++) if (px + d >= 0 && px + d < w && py >= 0 && py < h) data[py * w + px + d] = 210
  }
  const markH = (x: number, y: number) => {
    const px = Math.round(x * L + w / 2), py = Math.round(y * L + h / 2)
    for (let d = -1; d <= 1; d++) if (px >= 0 && px < w && py + d >= 0 && py + d < h) data[(py + d) * w + px] = 210
  }
  for (const c of xs) for (let i = -400; i <= 400; i++) { const [x, y] = sourcePoint(s, c, (i / 400) * 0.9); mark(x, y) }
  for (const c of levels) for (let i = -400; i <= 400; i++) { const [x, y] = sourcePoint(s, (i / 400) * 0.9, c); markH(x, y) }
  return { width: w, height: h, data }
}

describe('straightening', () => {
  it('finds no correction for an upright photo', () => {
    const g = photo({ roll: 0, vertical: 0, horizontal: 0 })
    const est = estimateStraighten(findLines(g, 'vertical'), findLines(g, 'horizontal'))
    expect(est.confidence).toBe('good')
    expect(Math.abs(est.roll)).toBeLessThan(0.4)
    expect(Math.abs(est.vertical)).toBeLessThan(0.02)
  })

  it('recovers a tilt', () => {
    const g = photo({ roll: 4, vertical: 0, horizontal: 0 })
    const est = estimateStraighten(findLines(g, 'vertical'))
    expect(est.roll).toBeCloseTo(4, 0)
    expect(Math.abs(est.vertical)).toBeLessThan(0.03)
  })

  it('recovers a camera pointed up (vertical keystone) with a small tilt', () => {
    const truth = { roll: -2, vertical: 0.15, horizontal: 0 }
    const g = photo(truth)
    const est = estimateStraighten(findLines(g, 'vertical'))
    expect(est.roll).toBeCloseTo(-2, 0)
    expect(est.vertical).toBeGreaterThan(0.1)
    expect(est.vertical).toBeLessThan(0.2)
  })

  it('falls back to level edges when there are no verticals', () => {
    const g = photo({ roll: 3, vertical: 0, horizontal: 0 }, 480, 360, [], [-0.5, 0.1, 0.5])
    const est = estimateStraighten(findLines(g, 'vertical'), findLines(g, 'horizontal'))
    expect(est.confidence).toBe('rough')
    expect(est.roll).toBeCloseTo(3, 0)
  })

  it('reports nothing found on a blank photo', () => {
    const g: Gray = { width: 200, height: 150, data: new Float32Array(200 * 150).fill(120) }
    expect(estimateStraighten(findLines(g, 'vertical'), findLines(g, 'horizontal')).confidence).toBe('none')
  })

  it('crops in just enough to hide empty corners, and warps an upright photo unchanged', () => {
    expect(cropZoom({ roll: 0, vertical: 0, horizontal: 0 }, 400, 300)).toBe(1)
    const z = cropZoom({ roll: 5, vertical: 0, horizontal: 0 }, 400, 300)
    expect(z).toBeGreaterThan(1.05)
    expect(z).toBeLessThan(1.3)
    const src = new Uint8ClampedArray(8 * 6 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 7) % 256))
    expect(Array.from(warpImage(src, 8, 6, { roll: 0, vertical: 0, horizontal: 0 }))).toEqual(Array.from(src))
    expect(isStraight({ roll: 0.01, vertical: 0, horizontal: 0 })).toBe(true)
  })
})

describe('matching photos', () => {
  const flat = (r: number, g: number, b: number) => {
    const a = new Uint8ClampedArray(64 * 4)
    for (let i = 0; i < a.length; i += 4) { a[i] = r; a[i + 1] = g; a[i + 2] = b; a[i + 3] = 255 }
    return a
  }
  it('brightens the darker photo, darkens the brighter one and evens out the tint', () => {
    const gains = matchGains([photoStats(flat(90, 90, 90)), photoStats(flat(170, 160, 140))])
    const y = (g: number[]) => 0.2126 * g[0] + 0.7152 * g[1] + 0.0722 * g[2]
    expect(y(gains[0])).toBeGreaterThan(1.1)
    expect(y(gains[1])).toBeLessThan(0.9)
    // The warm photo gets cooler (more blue than red), the neutral one slightly warmer.
    expect(gains[1][2] / gains[1][0]).toBeGreaterThan(1.05)
    expect(gains[0][0] / gains[0][2]).toBeGreaterThan(1.02)
  })
  it('leaves a single photo alone', () => {
    expect(matchGains([photoStats(flat(90, 90, 90))])).toEqual([[1, 1, 1]])
  })
})
