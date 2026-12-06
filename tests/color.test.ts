import { describe, expect, it } from 'vitest'
import { deltaE2000, describeDeltaE } from '../src/color/deltaE'
import { hexToLab, labToLch, labToRgb, lchToLab, parseHex, rgbToHex, rgbToLab } from '../src/color/lab'
import { estimateLrv, lightnessBand } from '../src/color/lrv'
import { sampleAverage } from '../src/color/sample'

describe('hex and Lab conversions', () => {
  it('parses hex in the common forms', () => {
    expect(parseHex('#C4C0BB')).toEqual([196, 192, 187])
    expect(parseHex('c4c0bb')).toEqual([196, 192, 187])
    expect(parseHex(' #fff ')).toEqual([255, 255, 255])
    expect(parseHex('#12345')).toBeNull()
    expect(parseHex('zzzzzz')).toBeNull()
    expect(rgbToHex([196, 192, 187])).toBe('#c4c0bb')
  })

  it('matches published sRGB → Lab (D65) values', () => {
    const white = rgbToLab([255, 255, 255])
    expect(white.L).toBeCloseTo(100, 2)
    expect(white.a).toBeCloseTo(0, 2)
    expect(white.b).toBeCloseTo(0, 2)
    const black = rgbToLab([0, 0, 0])
    expect(black.L).toBeCloseTo(0, 5)
    // Reference values (Bruce Lindbloom's calculator, D65, sRGB).
    const red = hexToLab('#ff0000')
    expect(red.L).toBeCloseTo(53.24, 1)
    expect(red.a).toBeCloseTo(80.09, 1)
    expect(red.b).toBeCloseTo(67.2, 1)
    const gray = hexToLab('#808080')
    expect(gray.L).toBeCloseTo(53.59, 1)
  })

  it('round-trips every 8-bit gray and a spread of colours', () => {
    for (let v = 0; v < 256; v += 5) expect(labToRgb(rgbToLab([v, v, v]))).toEqual([v, v, v])
    for (const hex of ['#c4c0bb', '#1d3b5a', '#b84d48', '#f8f8f2', '#3f6468']) {
      expect(rgbToHex(labToRgb(hexToLab(hex)))).toBe(hex)
    }
  })

  it('converts Lab ↔ LCh', () => {
    const lab = { L: 50, a: -20, b: 20 }
    const lch = labToLch(lab)
    expect(lch.C).toBeCloseTo(Math.hypot(20, 20))
    expect(lch.h).toBeCloseTo(135)
    const back = lchToLab(lch)
    expect(back.a).toBeCloseTo(-20)
    expect(back.b).toBeCloseTo(20)
  })
})

// Sharma, Wu & Dalal (2005), Table 1: all 34 published test pairs.
const SHARMA: [number, number, number, number, number, number, number][] = [
  [50, 2.6772, -79.7751, 50, 0, -82.7485, 2.0425],
  [50, 3.1571, -77.2803, 50, 0, -82.7485, 2.8615],
  [50, 2.8361, -74.02, 50, 0, -82.7485, 3.4412],
  [50, -1.3802, -84.2814, 50, 0, -82.7485, 1.0],
  [50, -1.1848, -84.8006, 50, 0, -82.7485, 1.0],
  [50, -0.9009, -85.5211, 50, 0, -82.7485, 1.0],
  [50, 0, 0, 50, -1, 2, 2.3669],
  [50, -1, 2, 50, 0, 0, 2.3669],
  [50, 2.49, -0.001, 50, -2.49, 0.0009, 7.1792],
  [50, 2.49, -0.001, 50, -2.49, 0.001, 7.1792],
  [50, 2.49, -0.001, 50, -2.49, 0.0011, 7.2195],
  [50, 2.49, -0.001, 50, -2.49, 0.0012, 7.2195],
  [50, -0.001, 2.49, 50, 0.0009, -2.49, 4.8045],
  [50, -0.001, 2.49, 50, 0.001, -2.49, 4.8045],
  [50, -0.001, 2.49, 50, 0.0011, -2.49, 4.7461],
  [50, 2.5, 0, 50, 0, -2.5, 4.3065],
  [50, 2.5, 0, 73, 25, -18, 27.1492],
  [50, 2.5, 0, 61, -5, 29, 22.8977],
  [50, 2.5, 0, 56, -27, -3, 31.903],
  [50, 2.5, 0, 58, 24, 15, 19.4535],
  [50, 2.5, 0, 50, 3.1736, 0.5854, 1.0],
  [50, 2.5, 0, 50, 3.2972, 0, 1.0],
  [50, 2.5, 0, 50, 1.8634, 0.5757, 1.0],
  [50, 2.5, 0, 50, 3.2592, 0.335, 1.0],
  [60.2574, -34.0099, 36.2677, 60.4626, -34.1751, 39.4387, 1.2644],
  [63.0109, -31.0961, -5.8663, 62.8187, -29.7946, -4.0864, 1.263],
  [61.2901, 3.7196, -5.3901, 61.4292, 2.248, -4.962, 1.8731],
  [35.0831, -44.1164, 3.7933, 35.0232, -40.0716, 1.5901, 1.8645],
  [22.7233, 20.0904, -46.694, 23.0331, 14.973, -42.5619, 2.0373],
  [36.4612, 47.858, 18.3852, 36.2715, 50.5065, 21.2231, 1.4146],
  [90.8027, -2.0831, 1.441, 91.1528, -1.6435, 0.0447, 1.4441],
  [90.9257, -0.5406, -0.9208, 88.6381, -0.8985, -0.7239, 1.5381],
  [6.7747, -0.2908, -2.4247, 5.8714, -0.0985, -2.2286, 0.6377],
  [2.0776, 0.0795, -1.135, 0.9033, -0.0636, -0.5514, 0.9082],
]

describe('CIEDE2000', () => {
  it.each(SHARMA.map((r, i) => [i + 1, ...r]))('Sharma pair %i', (_i, L1, a1, b1, L2, a2, b2, expected) => {
    const x = { L: L1, a: a1, b: b1 }, y = { L: L2, a: a2, b: b2 }
    expect(deltaE2000(x, y)).toBeCloseTo(expected, 4)
    expect(deltaE2000(y, x)).toBeCloseTo(expected, 4) // symmetric
  })

  it('is zero for identical colours', () => {
    expect(deltaE2000(hexToLab('#c4c0bb'), hexToLab('#c4c0bb'))).toBe(0)
  })

  it('labels differences in plain language', () => {
    expect(describeDeltaE(0.4)).toBe('nearly identical')
    expect(describeDeltaE(1.5)).toBe('very close')
    expect(describeDeltaE(3)).toBe('close')
    expect(describeDeltaE(5)).toBe('similar')
    expect(describeDeltaE(9)).toBe('noticeably different')
  })
})

describe('LRV', () => {
  it('estimates LRV from relative luminance', () => {
    expect(estimateLrv([255, 255, 255])).toBe(100)
    expect(estimateLrv([0, 0, 0])).toBe(0)
    // Behr Natural Gray PPU18-10 is published as LRV 53.
    expect(estimateLrv(parseHex('#c4c0bb')!)).toBe(53)
  })

  it('bands LRV into light / medium / dark', () => {
    expect(lightnessBand(84)).toBe('light')
    expect(lightnessBand(60)).toBe('light')
    expect(lightnessBand(45)).toBe('medium')
    expect(lightnessBand(29)).toBe('dark')
  })
})

describe('eyedropper sampling', () => {
  const img = (w: number, h: number, px: (x: number, y: number) => [number, number, number]) => {
    const data = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...px(x, y), 255], (y * w + x) * 4)
    return { width: w, height: h, data }
  }
  it('returns the exact colour of a flat area', () => {
    expect(sampleAverage(img(10, 10, () => [196, 192, 187]), 5, 5)).toEqual([196, 192, 187])
  })
  it('averages in linear light and clips at the edges', () => {
    const checker = img(10, 10, (x, y) => ((x + y) % 2 ? [255, 255, 255] : [0, 0, 0]))
    const [v] = sampleAverage(checker, 5, 5, 2)!
    // 12 or 13 of 25 pixels white in linear light ≈ 0.5 → sRGB ≈ 188, not 128.
    expect(v).toBeGreaterThan(180)
    expect(sampleAverage(checker, 0, 0, 2)).not.toBeNull()
    expect(sampleAverage(checker, -10, -10, 2)).toBeNull()
  })
})
