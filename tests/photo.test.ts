import { describe, expect, it } from 'vitest'
import { classify, fitLongEdge, halvingSteps, workingSize, MAX_CANVAS_PIXELS } from '../src/photo/sizing'
import { isHeicBytes, isSupportedName, looksLikeHeicName } from '../src/photo/formats'
import { orientationTransform, orientedSize, withExifOrientation } from '../src/photo/orientation'

describe('working size', () => {
  it('downscales regular photos to 2048 on the long edge', () => {
    expect(workingSize(4032, 3024)).toEqual({ width: 2048, height: 1536, kind: 'photo' })
    expect(workingSize(3024, 4032)).toEqual({ width: 1536, height: 2048, kind: 'photo' })
  })
  it('allows panoramas up to 4096 wide', () => {
    expect(workingSize(16000, 3500)).toEqual({ width: 4096, height: 896, kind: 'panorama' })
    expect(classify(4000, 2000)).toBe('panorama')
    expect(classify(4000, 2100)).toBe('photo')
  })
  it('never upscales', () => {
    expect(fitLongEdge(800, 600, 2048)).toEqual({ width: 800, height: 600 })
  })
  it('stays under the iPad canvas limit', () => {
    const s = workingSize(4096, 4096)
    expect(s.width * s.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS)
  })
  it('halves step by step and ends exactly on target', () => {
    expect(halvingSteps(8000, 6000, 2048, 1536)).toEqual([
      { width: 4000, height: 3000 },
      { width: 2048, height: 1536 },
    ])
    expect(halvingSteps(2048, 1536, 2048, 1536)).toEqual([{ width: 2048, height: 1536 }])
  })
})

describe('formats', () => {
  const ftyp = (brand: string) => new Uint8Array([0, 0, 0, 24, ...'ftyp'.split('').map((c) => c.charCodeAt(0)), ...brand.split('').map((c) => c.charCodeAt(0))])
  it('detects HEIC by bytes', () => {
    expect(isHeicBytes(ftyp('heic'))).toBe(true)
    expect(isHeicBytes(ftyp('mif1'))).toBe(true)
    expect(isHeicBytes(ftyp('isom'))).toBe(false)
    expect(isHeicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(false)
  })
  it('detects HEIC by name/type and accepts supported files', () => {
    expect(looksLikeHeicName('IMG_1234.HEIC', '')).toBe(true)
    expect(looksLikeHeicName('a.jpg', 'image/heif')).toBe(true)
    expect(isSupportedName('a.jpeg', '')).toBe(true)
    expect(isSupportedName('a.png', 'image/png')).toBe(true)
    expect(isSupportedName('a.gif', 'image/gif')).toBe(false)
  })
})

describe('EXIF orientation', () => {
  it('swaps size for rotated orientations', () => {
    expect(orientedSize(6, 400, 300)).toEqual({ width: 300, height: 400 })
    expect(orientedSize(3, 400, 300)).toEqual({ width: 400, height: 300 })
  })
  it('maps raw corners onto the upright canvas', () => {
    const apply = (m: number[], x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
    const w = 4, h = 2
    for (let o = 1; o <= 8; o++) {
      const m = orientationTransform(o, w, h)
      const size = orientedSize(o, w, h)
      for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h]]) {
        const [X, Y] = apply(m, x, y)
        expect(X).toBeGreaterThanOrEqual(0); expect(X).toBeLessThanOrEqual(size.width)
        expect(Y).toBeGreaterThanOrEqual(0); expect(Y).toBeLessThanOrEqual(size.height)
      }
    }
    // Orientation 6 (phone held upright): raw top-left goes to top-right.
    expect(apply(orientationTransform(6, w, h), 0, 0)).toEqual([h, 0])
  })
  it('inserts a valid EXIF segment after SOI', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
    const out = withExifOrientation(jpeg, 6)
    expect([...out.slice(0, 4)]).toEqual([0xff, 0xd8, 0xff, 0xe1])
    expect((out[4] << 8) | out[5]).toBe(out.length - jpeg.length - 2 + 0) // segment length excludes the FFE1 marker
    expect(out[2 + 29]).toBe(6)
  })
})
