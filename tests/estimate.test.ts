import { describe, expect, it } from 'vitest'
import { DEFAULT_ROOM, estimateFor, purchaseFor, purchaseText, recommendedSheen, surfaceArea, type RoomSize } from '../src/schemes/estimate'
import { buyLines, listRows, sampleLines, shoppingText } from '../src/schemes/shopping'
import type { Catalog, CatalogColor } from '../src/catalog/catalog'
import type { Surface } from '../src/projects/db'

const room = (p: Partial<RoomSize> = {}): RoomSize => ({ ...DEFAULT_ROOM, ...p })

describe('surface areas', () => {
  it('walls: perimeter × height minus doors and windows', () => {
    const r = room({ length: 14, width: 12, height: 8, doors: 2, windows: 3, doorWidth: 3, doorHeight: 7, windowWidth: 3, windowHeight: 4 })
    const a = surfaceArea('walls', r)
    // 2 × 26 × 8 = 416; minus 2 × 21 = 42; minus 3 × 12 = 36
    expect(a.area).toBeCloseTo(338)
    expect(a.steps[0]).toBe('2 × (14 + 12) × 8 ft = 416 sq ft')
    expect(a.steps.at(-1)).toBe('= 338 sq ft')
  })

  it('walls never go negative and subtract custom wall areas', () => {
    const r = room({ length: 12, width: 10, height: 8, doors: 0, windows: 0, custom: { a: { area: 96, ofWalls: true }, c: { area: 40, ofWalls: false } } })
    expect(surfaceArea('walls', r, { customIds: ['a', 'c'] }).area).toBeCloseTo(352 - 96)
    expect(surfaceArea('walls', room({ length: 1, width: 1, height: 1, doors: 5 })).area).toBe(0)
  })

  it('ceiling, doors and custom surfaces', () => {
    const r = room({ length: 15, width: 11, doors: 2, doorWidth: 3, doorHeight: 7, doorBothSides: true, custom: { x: { area: 30, ofWalls: false } } })
    expect(surfaceArea('ceiling', r).area).toBe(165)
    expect(surfaceArea('door', r).area).toBe(84)
    expect(surfaceArea('custom', r, { surfaceId: 'x' }).area).toBe(30)
    expect(surfaceArea('custom', r, { surfaceId: 'missing' }).area).toBe(0)
  })

  it('trim: baseboards, casings and crown at the trim width', () => {
    const r = room({ length: 12, width: 12, doors: 1, windows: 1, doorWidth: 3, doorHeight: 7, windowWidth: 3, windowHeight: 4, trimInches: 6, crown: true })
    // baseboard 48 - 3 = 45; door 2×7+3 = 17; window 2×(3+4) = 14; crown 48 → 124 ft × 0.5 ft
    expect(surfaceArea('trim', r).area).toBeCloseTo(62)
  })
})

describe('purchase sizes', () => {
  it('rounds to quarts, gallons and buckets', () => {
    expect(purchaseFor(0)).toEqual({ fiveGallon: 0, gallons: 0, quarts: 0 })
    expect(purchaseFor(0.2)).toEqual({ fiveGallon: 0, gallons: 0, quarts: 1 })
    expect(purchaseFor(0.25)).toEqual({ fiveGallon: 0, gallons: 0, quarts: 1 })
    expect(purchaseFor(0.4)).toEqual({ fiveGallon: 0, gallons: 0, quarts: 2 })
    expect(purchaseFor(0.6)).toEqual({ fiveGallon: 0, gallons: 1, quarts: 0 })
    expect(purchaseFor(2)).toEqual({ fiveGallon: 0, gallons: 2, quarts: 0 })
    expect(purchaseFor(2.0000001)).toEqual({ fiveGallon: 0, gallons: 2, quarts: 0 })
    expect(purchaseFor(2.2)).toEqual({ fiveGallon: 0, gallons: 2, quarts: 1 })
    expect(purchaseFor(2.3)).toEqual({ fiveGallon: 0, gallons: 3, quarts: 0 })
    expect(purchaseFor(3.6)).toEqual({ fiveGallon: 1, gallons: 0, quarts: 0 })
    expect(purchaseFor(6.1)).toEqual({ fiveGallon: 1, gallons: 1, quarts: 1 })
    expect(purchaseFor(9.5)).toEqual({ fiveGallon: 2, gallons: 0, quarts: 0 })
  })

  it('describes purchases in words', () => {
    expect(purchaseText({ fiveGallon: 1, gallons: 2, quarts: 1 })).toBe('1 five-gallon bucket + 2 gallons + 1 quart')
    expect(purchaseText({ fiveGallon: 0, gallons: 0, quarts: 2 })).toBe('2 quarts')
  })

  it('estimates gallons from area, coats and coverage, and shows the math', () => {
    const e = estimateFor({ area: 350, steps: ['350 sq ft'] }, room({ coats: 2, coverage: 350 }))
    expect(e.gallons).toBeCloseTo(2)
    expect(e.purchase).toEqual({ fiveGallon: 0, gallons: 2, quarts: 0 })
    expect(e.steps).toContain('350 sq ft × 2 coats ÷ 350 sq ft per gallon = 2.00 gallons')
    expect(e.steps.at(-1)).toBe('Buy 2 gallons')
  })
})

describe('sheen recommendations', () => {
  it('follows the usual rules by surface and room', () => {
    expect(recommendedSheen('ceiling', 'bathroom').sheen).toBe('flat')
    expect(recommendedSheen('trim', 'living').sheen).toBe('semi-gloss')
    expect(recommendedSheen('door', 'bedroom').sheen).toBe('semi-gloss')
    expect(recommendedSheen('walls', 'living').sheen).toBe('eggshell')
    expect(recommendedSheen('walls', 'bathroom').sheen).toBe('satin')
    expect(recommendedSheen('walls', 'kids').sheen).toBe('satin')
    expect(recommendedSheen('custom', 'living', 'Kitchen cabinets').sheen).toBe('semi-gloss')
    expect(recommendedSheen('custom', 'living', 'Accent wall').sheen).toBe('eggshell')
  })
})

describe('shopping list', () => {
  const color = (code: string, name: string, hex: string): CatalogColor => ({ code, name, hex, lrv: 70, family: 'White' } as CatalogColor)
  const colors = [color('PPU18-06', 'Silver Drop', '#dcdcd5'), color('PR-W15', 'Ultra Pure White', '#f8f8f6')]
  const catalog = { meta: { source: '', retrievedAt: '', count: 2 }, colors, byCode: new Map(colors.map((c) => [c.code.toLowerCase().replace(/[^a-z0-9]/g, ''), c])) } as unknown as Catalog
  const surface = (id: string, name: string, kind: Surface['kind']): Surface => ({ id, projectId: 'p', name, kind, sheen: 'eggshell', hidden: false, order: 0, createdAt: 0 })
  const surfaces = [surface('w', 'Walls', 'walls'), surface('t', 'Trim', 'trim'), surface('d', 'Doors', 'door'), surface('c', 'Ceiling', 'ceiling')]

  it('lists painted surfaces and shares cans for the same color and sheen', async () => {
    const { codeKey } = await import('../src/catalog/catalog')
    const cat = { ...catalog, byCode: new Map(colors.map((c) => [codeKey(c.code), c])) } as Catalog
    const choices = [
      { surfaceId: 'w', name: 'Walls', colorCode: 'PPU18-06', sheen: 'eggshell' as const },
      { surfaceId: 't', name: 'Trim', colorCode: 'PR-W15', sheen: 'semi-gloss' as const },
      { surfaceId: 'd', name: 'Doors', colorCode: 'PR-W15', sheen: 'semi-gloss' as const },
      { surfaceId: 'c', name: 'Ceiling', sheen: 'flat' as const },
    ]
    const r = room({ length: 12, width: 12, height: 8, doors: 1, windows: 1 })
    const rows = listRows(choices, surfaces, r, cat)
    expect(rows.map((x) => x.surface.name)).toEqual(['Walls', 'Trim', 'Doors'])
    const buys = buyLines(rows)
    expect(buys).toHaveLength(2)
    expect(buys[1].surfaces).toEqual(['Trim', 'Doors'])
    expect(buys[1].gallons).toBeCloseTo(rows[1].estimate.gallons + rows[2].estimate.gallons)
    const text = shoppingText('Den', rows, r)
    expect(text).toContain('Silver Drop PPU18-06, Eggshell')
    expect(text).toContain('Ultra Pure White PR-W15, Semi-Gloss')

    const samples = sampleLines([{ title: 'A', choices }, { title: 'B', choices: [{ surfaceId: 'w', name: 'Walls', colorCode: 'PR-W15', sheen: 'eggshell' }] }], cat, ['PPU18-06'])
    expect(samples.map((s) => s.color.code)).toEqual(['PPU18-06', 'PR-W15'])
    expect(samples[0].usedIn).toEqual(['A: Walls', 'Favorite'])
    expect(samples[1].usedIn).toEqual(['A: Trim, Doors', 'B: Walls'])
  })
})
