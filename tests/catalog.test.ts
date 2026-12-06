import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_FILTERS, buildCatalog, filterColors, nearestColors, type CatalogFile } from '../src/catalog/catalog'
import { deltaE2000 } from '../src/color/deltaE'
import { hexToLab, parseHex } from '../src/color/lab'
import { estimateLrv } from '../src/color/lrv'

const file = JSON.parse(readFileSync(resolve(__dirname, '../public/data/behr-colors.json'), 'utf8')) as CatalogFile
const catalog = buildCatalog(file)

describe('bundled Behr catalogue', () => {
  it('is complete and well-formed', () => {
    expect(catalog.colors.length).toBe(file.meta.count)
    expect(catalog.colors.length).toBeGreaterThan(5000)
    expect(catalog.byCode.size).toBe(catalog.colors.length) // unique codes
    for (const c of catalog.colors) {
      expect(c.hex).toMatch(/^#[0-9a-f]{6}$/)
      expect(c.name.length).toBeGreaterThan(0)
      expect(c.lrv).toBeGreaterThanOrEqual(0)
      expect(c.lrv).toBeLessThanOrEqual(100)
    }
  })

  it("has LRVs that agree with each colour's hex (data integrity check)", () => {
    const off = catalog.colors.filter((c) => Math.abs(estimateLrv(parseHex(c.hex)!) - c.lrv) > 4)
    expect(off.length).toBeLessThan(catalog.colors.length * 0.01)
  })
})

describe('search and browse', () => {
  it('finds by code regardless of punctuation, exact code first', () => {
    for (const q of ['PPU18-10', 'ppu18 10', 'ppu1810']) {
      expect(filterColors(catalog, { ...DEFAULT_FILTERS, query: q })[0].name).toBe('Natural Gray')
    }
  })

  it('finds by name words in any order', () => {
    const res = filterColors(catalog, { ...DEFAULT_FILTERS, query: 'gray natural' })
    expect(res.some((c) => c.code === 'PPU18-10')).toBe(true)
    expect(filterColors(catalog, { ...DEFAULT_FILTERS, query: 'swiss coffee' })[0].code).toBe('12')
  })

  it('hides retired colours unless asked, except an exact code match', () => {
    const retired = catalog.colors.find((c) => c.retired)!
    expect(filterColors(catalog, DEFAULT_FILTERS).includes(retired)).toBe(false)
    expect(filterColors(catalog, { ...DEFAULT_FILTERS, includeRetired: true }).includes(retired)).toBe(true)
    expect(filterColors(catalog, { ...DEFAULT_FILTERS, query: retired.code })[0]).toBe(retired)
  })

  it('filters by family, lightness band and LRV range', () => {
    const blues = filterColors(catalog, { ...DEFAULT_FILTERS, family: 'Blue', bands: ['dark'] })
    expect(blues.length).toBeGreaterThan(10)
    expect(blues.every((c) => c.family === 'Blue' && c.lrv < 30)).toBe(true)
    const mid = filterColors(catalog, { ...DEFAULT_FILTERS, lrvMin: 40, lrvMax: 50 })
    expect(mid.every((c) => c.lrv >= 40 && c.lrv <= 50)).toBe(true)
  })

  it('orders a family light to dark within each hue strip', () => {
    const grays = filterColors(catalog, { ...DEFAULT_FILTERS, family: 'Gray' })
    expect(grays.length).toBeGreaterThan(50)
    expect(grays.every((c) => c.family === 'Gray')).toBe(true)
    expect(grays[0].lrv).toBeGreaterThan(grays[grays.length - 1].lrv)
  })
})

describe('nearest colour by ΔE00', () => {
  it('returns an exact catalogue colour first with ΔE 0', () => {
    const [first] = nearestColors(catalog, hexToLab('#c4c0bb'))
    expect(first.color.code).toBe('PPU18-10')
    expect(first.deltaE).toBe(0)
  })

  it('agrees with a brute-force ranking', () => {
    for (const hex of ['#7a9591', '#336699', '#e0c9a6', '#20262b', '#ff00ff']) {
      const target = hexToLab(hex)
      const brute = catalog.colors
        .filter((c) => !c.retired)
        .map((c) => ({ code: c.code, d: deltaE2000(target, c.lab) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 5)
      const got = nearestColors(catalog, target, 5)
      expect(got.map((m) => m.color.code)).toEqual(brute.map((b) => b.code))
      for (let i = 1; i < got.length; i++) expect(got[i].deltaE).toBeGreaterThanOrEqual(got[i - 1].deltaE)
    }
  })
})

describe('undertone filter', () => {
  it('labels every colour and filters by warm / cool / neutral', () => {
    expect(catalog.colors.every((c) => c.undertone.label.length > 0)).toBe(true)
    const warm = filterColors(catalog, { ...DEFAULT_FILTERS, temperatures: ['warm'] })
    const cool = filterColors(catalog, { ...DEFAULT_FILTERS, temperatures: ['cool'] })
    const neutral = filterColors(catalog, { ...DEFAULT_FILTERS, temperatures: ['neutral'] })
    expect(warm.every((c) => c.undertone.temperature === 'warm')).toBe(true)
    expect(cool.every((c) => c.undertone.temperature === 'cool')).toBe(true)
    expect(warm.length + cool.length + neutral.length).toBe(filterColors(catalog, DEFAULT_FILTERS).length)
    const both = filterColors(catalog, { ...DEFAULT_FILTERS, temperatures: ['warm', 'cool'] })
    expect(both.length).toBe(warm.length + cool.length)
    // Warm grays and cool grays both exist in Behr's grays.
    const grays = (t: 'warm' | 'cool') => filterColors(catalog, { ...DEFAULT_FILTERS, family: 'Gray', temperatures: [t] }).length
    expect(grays('warm')).toBeGreaterThan(10)
    expect(grays('cool')).toBeGreaterThan(10)
  })
})

describe('warm / cool filter inside a hue family', () => {
  it('finds warmer and cooler versions of every hue family', () => {
    for (const family of ['Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple'] as const) {
      const all = filterColors(catalog, { ...DEFAULT_FILTERS, family })
      const warmer = filterColors(catalog, { ...DEFAULT_FILTERS, family, temperatures: ['warm'] })
      const middle = filterColors(catalog, { ...DEFAULT_FILTERS, family, temperatures: ['neutral'] })
      const cooler = filterColors(catalog, { ...DEFAULT_FILTERS, family, temperatures: ['cool'] })
      expect(warmer.length, `${family} warmer`).toBeGreaterThan(all.length * 0.15)
      expect(cooler.length, `${family} cooler`).toBeGreaterThan(all.length * 0.15)
      expect(warmer.length + middle.length + cooler.length).toBe(all.length)
      expect(warmer.every((c) => c.lean?.lean === 'warmer')).toBe(true)
    }
  })
  it('keeps the colour’s own temperature for neutral families and with no family', () => {
    const grays = filterColors(catalog, { ...DEFAULT_FILTERS, family: 'Gray', temperatures: ['warm'] })
    expect(grays.every((c) => c.undertone.temperature === 'warm')).toBe(true)
    const any = filterColors(catalog, { ...DEFAULT_FILTERS, temperatures: ['cool'] })
    expect(any.every((c) => c.undertone.temperature === 'cool')).toBe(true)
  })
})
