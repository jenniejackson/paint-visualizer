import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildCatalog, codeKey, type CatalogFile } from '../src/catalog/catalog'
import { describeColor, dominantColors, samplePixels, seededRandom } from '../src/color/extract'
import { hexToLab, parseHex } from '../src/color/lab'
import { MOODS, buildProfile, checkFit, moodPalette, schemePalette, suggestPalettes, surprisePalette, type FixedInput, type Palette } from '../src/harmony/palettes'
import { imageFromHtml } from '../src/harmony/fromLink'
import { boundsOf, pointInPolygon } from '../src/harmony/geometry'

const catalog = buildCatalog(JSON.parse(readFileSync(resolve(__dirname, '../public/data/behr-colors.json'), 'utf8')) as CatalogFile)

const ROOMS: Record<string, FixedInput[]> = {
  oak: [{ label: 'Floor', colors: [{ hex: '#a8774a', weight: 0.6 }, { hex: '#7d5434', weight: 0.4 }] }, { label: 'Cabinets', colors: [{ hex: '#ecebe6', weight: 1 }] }],
  grayTile: [{ label: 'Tile', colors: [{ hex: '#b9bcbf', weight: 0.8 }, { hex: '#8e9296', weight: 0.2 }] }, { label: 'Sofa', colors: [{ hex: '#2b3a55', weight: 1 }] }],
  greenSofa: [{ label: 'Sofa', colors: [{ hex: '#5e7356', weight: 1 }] }, { label: 'Rug', colors: [{ hex: '#d9cbb2', weight: 1 }] }],
  empty: [],
}

/** RGBA pixels: `n` of each colour. */
function pixels(spec: [string, number][]): { data: Uint8ClampedArray; w: number } {
  const total = spec.reduce((s, [, n]) => s + n, 0)
  const data = new Uint8ClampedArray(total * 4)
  let i = 0
  for (const [hex, n] of spec) {
    const [r, g, b] = parseHex(hex)!
    for (let k = 0; k < n; k++, i++) data.set([r, g, b, 255], i * 4)
  }
  return { data, w: total }
}

describe('dominant colours (k-means in Lab)', () => {
  it('finds the colours of a two-tone surface and their shares', () => {
    const { data, w } = pixels([['#a8774a', 700], ['#ecebe6', 300]])
    const d = dominantColors(samplePixels(data, w, 1))
    expect(d).toHaveLength(2)
    expect(d[0].hex).toBe('#a8774a')
    expect(d[0].weight).toBeCloseTo(0.7, 2)
    expect(d[1].hex).toBe('#ecebe6')
  })

  it('merges shades the eye cannot tell apart and drops specks', () => {
    const { data, w } = pixels([['#808080', 500], ['#828282', 480], ['#ff0000', 20]])
    const d = dominantColors(samplePixels(data, w, 1))
    expect(d).toHaveLength(1)
    expect(d[0].weight).toBe(1)
  })

  it('only reads pixels inside the mask, and skips black shadows and blown highlights', () => {
    const { data, w } = pixels([['#2b3a55', 50], ['#d9cbb2', 50], ['#000000', 20], ['#ffffff', 20]])
    const mask = new Uint8Array(w)
    mask.fill(255, 0, 50)
    mask.fill(255, 100, 140)
    const d = dominantColors(samplePixels(data, w, 1, mask))
    expect(d.map((c) => c.hex)).toEqual(['#2b3a55'])
  })

  it('is repeatable', () => {
    const { data, w } = pixels([['#a8774a', 300], ['#7d5434', 300], ['#ecebe6', 300], ['#2b3a55', 100]])
    const s = samplePixels(data, w, 1)
    expect(dominantColors(s)).toEqual(dominantColors(s))
  })
})

describe('describing fixed colours', () => {
  const t = (hex: string) => describeColor(hexToLab(hex)).text
  it('names everyday colours with their undertone', () => {
    expect(t('#d8ccb4')).toBe('Warm beige with a yellow undertone')
    expect(t('#b8c0cc')).toBe('Cool blue-gray with a blue undertone')
    expect(t('#808080')).toBe('Gray, no undertone')
    expect(t('#7d5434')).toBe('Warm brown')
    expect(t('#2b3a55')).toMatch(/navy/)
  })
})

describe('room profile', () => {
  it('reads an oak floor with white cabinets as warm, with the floor as its accent', () => {
    const room = buildProfile(ROOMS.oak)
    expect(room.temperature).toBe('warm')
    expect(room.accent?.source).toBe('Floor')
    expect(room.swatches.reduce((s, x) => s + x.weight, 0)).toBeCloseTo(1, 6)
  })
  it('reads gray tile with a navy sofa as cool', () => {
    expect(buildProfile(ROOMS.grayTile).temperature).toBe('cool')
  })
})

function checkRoles(p: Palette) {
  for (const c of [p.walls, p.trim, p.ceiling, p.door]) {
    expect(catalog.byCode.get(codeKey(c.code))).toBe(c) // Behr only
    expect(c.retired).toBeFalsy()
  }
  expect(p.ceiling.lrv > p.walls.lrv || p.ceiling === p.walls).toBe(true) // ceiling lighter than walls (or the same white)
  expect(p.trim.chroma).toBeLessThan(8) // trim is a white
  if (p.walls.lrv <= 85) expect(p.trim.lrv).toBeGreaterThanOrEqual(p.walls.lrv + 6)
  expect(p.door === p.trim || Math.abs(p.walls.lrv - p.door.lrv) >= 25).toBe(true) // accent contrast
  expect(p.why.length).toBeGreaterThan(20)
}

describe('palettes', () => {
  for (const [name, items] of Object.entries(ROOMS)) {
    it(`suggests sensible Behr palettes for the ${name} room`, () => {
      const room = buildProfile(items)
      const list = suggestPalettes(catalog, room)
      expect(list.length).toBeGreaterThanOrEqual(5)
      expect(new Set(list.map((p) => p.walls.code)).size).toBe(list.length)
      expect(list.map((p) => p.scheme)).toEqual(expect.arrayContaining(['neutral', 'monochromatic', 'analogous', 'complementary', 'triadic']))
      for (const p of list) {
        checkRoles(p)
        expect(checkFit(p.walls.lab, room)?.level).not.toBe('clash')
      }
    })
  }

  it('picks safe neutrals that share the room undertone', () => {
    const warm = schemePalette(catalog, buildProfile(ROOMS.oak), 'neutral')!
    expect(['warm', 'neutral']).toContain(warm.walls.undertone.temperature)
    expect(warm.walls.chroma).toBeLessThan(10)
    expect(warm.trim.undertone.temperature).not.toBe('cool')
    const cool = schemePalette(catalog, buildProfile(ROOMS.grayTile), 'neutral')!
    expect(['cool', 'neutral']).toContain(cool.walls.undertone.temperature)
  })

  it('puts complementary walls across the wheel from the room accent', () => {
    const room = buildProfile(ROOMS.oak)
    const p = schemePalette(catalog, room, 'complementary')!
    const d = Math.abs(((p.walls.hue - room.accent!.lch.h + 540) % 360) - 180)
    expect(d).toBeGreaterThan(150)
  })
})

describe('Surprise me', () => {
  it('gives a different, valid palette on every tap', () => {
    const room = buildProfile(ROOMS.oak)
    const rand = seededRandom(42)
    const avoid = new Set<string>()
    const walls: string[] = []
    let last: Palette['scheme'] | undefined
    for (let i = 0; i < 20; i++) {
      const p = surprisePalette(catalog, room, rand, avoid, last)!
      checkRoles(p)
      walls.push(p.walls.code)
      avoid.add(p.walls.code)
      last = p.scheme
    }
    expect(new Set(walls).size).toBe(20)
  })

  it('works before any furnishings are added', () => {
    expect(surprisePalette(catalog, buildProfile([]), seededRandom(1), new Set())).not.toBeNull()
  })
})

describe('works with your room?', () => {
  const beigeFloor = buildProfile([{ label: 'Floor', colors: [{ hex: '#d8ccb4', weight: 1 }] }])
  it('flags a pink-beige next to a yellow-beige floor', () => {
    expect(checkFit(hexToLab('#d4c2bf'), beigeFloor)).toMatchObject({ level: 'clash', text: 'Its pink undertone may clash with the yellow undertone of your floor.' })
  })
  it('flags a cool gray next to a warm wood floor', () => {
    const fit = checkFit(hexToLab('#b4bec6'), buildProfile(ROOMS.oak))!
    expect(fit.level).not.toBe('good')
  })
  it('passes a warm white with the same undertone, and a true gray', () => {
    expect(checkFit(hexToLab('#f1ede0'), beigeFloor)).toMatchObject({ level: 'good', text: 'Shares the warm undertone of your floor.' })
    expect(checkFit(hexToLab('#9a9a9a'), beigeFloor)?.level).toBe('good')
  })
  it('says nothing when no fixed colours are known', () => {
    expect(checkFit(hexToLab('#c9b3b5'), buildProfile([]))).toBeNull()
  })
})

describe('outline geometry', () => {
  it('tests points against a polygon and bounds it', () => {
    const sq = [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 20 }, { x: 10, y: 20 }]
    expect(pointInPolygon(15, 15, sq)).toBe(true)
    expect(pointInPolygon(25, 15, sq)).toBe(false)
    expect(boundsOf(sq, 100, 100)).toEqual({ x: 10, y: 10, w: 10, h: 10 })
    expect(boundsOf([], 100, 50)).toEqual({ x: 0, y: 0, w: 100, h: 50 })
  })
})

describe('moods and styles for Surprise me', () => {
  for (const mood of MOODS) {
    it(`${mood.label}: walls in its range, room-friendly, different each tap`, () => {
      for (const items of Object.values(ROOMS)) {
        const room = buildProfile(items)
        const rand = seededRandom(mood.label.length * 7 + items.length)
        const avoid = new Set<string>()
        for (let i = 0; i < 6; i++) {
          const p = moodPalette(catalog, room, mood.id, rand, avoid)!
          expect(p, `${mood.id} gave nothing`).not.toBeNull()
          expect(p.mood).toBe(mood.id)
          checkRoles(p)
          expect(p.walls.lrv).toBeGreaterThanOrEqual(mood.lrv[0])
          expect(p.walls.lrv).toBeLessThanOrEqual(mood.lrv[1])
          expect(checkFit(p.walls.lab, room)?.level).not.toBe('clash')
          expect(avoid.has(p.walls.code)).toBe(false)
          avoid.add(p.walls.code)
        }
      }
    })
  }

  it('moody walls are dark and airy walls are light', () => {
    const room = buildProfile(ROOMS.oak)
    expect(moodPalette(catalog, room, 'moody', seededRandom(3), new Set())!.walls.lrv).toBeLessThan(30)
    expect(moodPalette(catalog, room, 'airy', seededRandom(3), new Set())!.walls.lrv).toBeGreaterThan(70)
  })
})

describe('pictures from links', () => {
  it("finds a shop page's preview picture", () => {
    const html = '<head><meta property="og:image" content="/img/rug.jpg?w=800&amp;h=600"></head>'
    expect(imageFromHtml(html, 'https://shop.example/rugs/1')).toBe('https://shop.example/img/rug.jpg?w=800&h=600')
    expect(imageFromHtml('<meta content="https://cdn.example/a.png" name="twitter:image">', 'https://x.example')).toBe('https://cdn.example/a.png')
    expect(imageFromHtml('<p>nothing</p>', 'https://x.example')).toBeNull()
  })
})
