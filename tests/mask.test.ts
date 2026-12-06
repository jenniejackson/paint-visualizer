import { describe, expect, it } from 'vitest'
import {
  createMask, decodeMask, diffRect, encodeMask, featherMask, fillPolygon, fillSoftPolygon, maskBounds, MaskHistory,
  pressureRadius, readRect, stampDisc, stampSegment, writeRect, isMaskEmpty,
} from '../src/mask'

const sum = (d: Uint8Array) => d.reduce((a, b) => a + b, 0)

describe('brush', () => {
  it('stamps a disc with roughly the right area and an anti-aliased rim', () => {
    const m = createMask(100, 100)
    stampDisc(m, 50, 50, 10, 'add')
    expect(sum(m.data) / 255).toBeCloseTo(Math.PI * 100, -1)
    expect(m.data[50 * 100 + 50]).toBe(255)
    expect(m.data[50 * 100 + 75]).toBe(0)
    expect([...m.data].some((v) => v > 0 && v < 255)).toBe(true)
  })

  it('erases without raising pixels, and adding never lowers them', () => {
    const m = createMask(50, 50)
    m.data.fill(255)
    stampDisc(m, 25, 25, 5, 'erase')
    expect(m.data[25 * 50 + 25]).toBe(0)
    expect(m.data[0]).toBe(255)
    const before = m.data.slice()
    stampDisc(m, 25, 25, 3, 'add')
    for (let i = 0; i < m.data.length; i++) expect(m.data[i]).toBeGreaterThanOrEqual(before[i])
  })

  it('fills the whole segment between points with no gaps', () => {
    const m = createMask(200, 20)
    stampDisc(m, 10, 10, 3, 'add')
    stampSegment(m, { x: 10, y: 10, r: 3 }, { x: 190, y: 10, r: 3 }, 'add')
    for (let x = 10; x <= 190; x++) expect(m.data[10 * 200 + x]).toBe(255)
  })

  it('uses Apple Pencil pressure only for pens', () => {
    expect(pressureRadius(20, 'touch', 0.5)).toBe(20)
    expect(pressureRadius(20, 'mouse', 0.5)).toBe(20)
    expect(pressureRadius(20, 'pen', 1)).toBe(20)
    expect(pressureRadius(20, 'pen', 0.1)).toBeLessThan(10)
    expect(pressureRadius(20, 'pen', 0)).toBe(20)
  })
})

describe('polygon', () => {
  it('fills a rectangle exactly and an axis-aligned half pixel by half', () => {
    const m = createMask(20, 20)
    fillPolygon(m, [{ x: 2, y: 2 }, { x: 10.5, y: 2 }, { x: 10.5, y: 8 }, { x: 2, y: 8 }], 'add')
    expect(m.data[5 * 20 + 5]).toBe(255)
    expect(m.data[5 * 20 + 10]).toBeGreaterThan(110)
    expect(m.data[5 * 20 + 10]).toBeLessThan(145)
    expect(m.data[5 * 20 + 11]).toBe(0)
    expect(m.data[1 * 20 + 5]).toBe(0)
    expect(sum(m.data) / 255).toBeCloseTo(8.5 * 6, 0)
  })

  it('cuts out with erase mode and ignores degenerate shapes', () => {
    const m = createMask(20, 20)
    m.data.fill(255)
    fillPolygon(m, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }], 'erase')
    expect(m.data[1 * 20 + 1]).toBe(0)
    expect(m.data[19 * 20 + 19]).toBe(255)
    expect(fillPolygon(m, [{ x: 0, y: 0 }, { x: 5, y: 5 }], 'add')).toBeNull()
  })
})

describe('mask storage and rectangles', () => {
  it('round-trips through run-length encoding and stays small', () => {
    const m = createMask(2048, 1536)
    stampDisc(m, 600, 600, 300, 'add')
    fillPolygon(m, [{ x: 1000, y: 100 }, { x: 1900, y: 120 }, { x: 1800, y: 1400 }], 'add')
    const rle = encodeMask(m)
    expect(rle.length).toBeLessThan(40_000)
    expect(decodeMask(rle, 2048, 1536).data).toEqual(m.data)
    expect(decodeMask(encodeMask(createMask(7, 3)), 7, 3).data).toEqual(new Uint8Array(21))
  })

  it('finds bounds and differences', () => {
    const m = createMask(30, 30)
    expect(maskBounds(m)).toBeNull()
    expect(isMaskEmpty(m)).toBe(true)
    const before = m.data.slice()
    m.data[5 * 30 + 7] = 9
    m.data[12 * 30 + 3] = 1
    expect(maskBounds(m)).toEqual({ x0: 3, y0: 5, x1: 8, y1: 13 })
    expect(diffRect(before, m.data, 30, 30)).toEqual({ x0: 3, y0: 5, x1: 8, y1: 13 })
    const r = { x0: 2, y0: 4, x1: 9, y1: 14 }
    const patch = readRect(m, r)
    const other = createMask(30, 30)
    writeRect(other, r, patch)
    expect(other.data).toEqual(m.data)
  })

  it('feathers edges without moving the centre of the area', () => {
    const m = createMask(40, 40)
    fillPolygon(m, [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }], 'add')
    const f = featherMask(m, 1)
    expect(f.data[20 * 40 + 20]).toBe(255)
    expect(f.data[20 * 40 + 10]).toBeGreaterThan(0)
    expect(f.data[20 * 40 + 10]).toBeLessThan(255)
    expect(Math.abs(sum(f.data) - sum(m.data)) / sum(m.data)).toBeLessThan(0.02)
  })
})

describe('undo history', () => {
  it('undoes and redoes edits per mask', () => {
    const masks = new Map([['walls', createMask(20, 20)], ['trim', createMask(20, 20)]])
    const h = new MaskHistory()
    const walls = masks.get('walls')!
    let before = walls.data.slice()
    const r1 = stampDisc(walls, 5, 5, 3, 'add')
    h.record('walls', walls, before, r1)
    const afterFirst = walls.data.slice()
    before = walls.data.slice()
    const r2 = stampDisc(walls, 15, 15, 3, 'add')
    h.record('walls', walls, before, r2)
    expect(h.undo((k) => masks.get(k))!.key).toBe('walls')
    expect(walls.data).toEqual(afterFirst)
    h.undo((k) => masks.get(k))
    expect(isMaskEmpty(walls)).toBe(true)
    expect(h.canUndo).toBe(false)
    h.redo((k) => masks.get(k))
    expect(walls.data).toEqual(afterFirst)
    expect(h.canRedo).toBe(true)
    h.drop('walls')
    expect(h.canRedo).toBe(false)
  })

  it('drops the oldest steps beyond its memory budget', () => {
    const m = createMask(100, 100)
    const h = new MaskHistory(25_000)
    for (let i = 0; i < 5; i++) {
      const before = m.data.slice()
      h.record('a', m, before, { x0: 0, y0: 0, x1: 100, y1: 100 })
    }
    let n = 0
    while (h.undo(() => m)) n++
    expect(n).toBe(1)
  })
})

describe('soft polygon fill', () => {
  const square = [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }]

  it('keeps the middle solid and ramps the edge over a few pixels', () => {
    const m = createMask(40, 40)
    const r = fillSoftPolygon(m, square, 'add', 2)
    expect(r).not.toBeNull()
    const at = (x: number, y: number) => m.data[y * 40 + x]
    expect(at(20, 20)).toBe(255)
    // Across the left edge (x = 10): fades in, no hard step.
    const row = [6, 8, 10, 12, 14].map((x) => at(x, 20))
    expect(row[0]).toBeLessThan(row[1])
    expect(row[1]).toBeLessThan(row[2])
    expect(row[2]).toBeLessThan(row[3])
    expect(row[2]).toBeGreaterThan(60)
    expect(row[2]).toBeLessThan(200)
    expect(at(2, 20)).toBe(0)
  })

  it('cuts out softly too', () => {
    const m = createMask(40, 40)
    m.data.fill(255)
    fillSoftPolygon(m, square, 'erase', 2)
    expect(m.data[20 * 40 + 20]).toBe(0)
    expect(m.data[20 * 40 + 2]).toBe(255)
    expect(m.data[20 * 40 + 10]).toBeGreaterThan(50)
    expect(m.data[20 * 40 + 10]).toBeLessThan(200)
  })

  it('softness 0 is the plain fill', () => {
    const a = createMask(40, 40), b = createMask(40, 40)
    fillSoftPolygon(a, square, 'add', 0)
    fillPolygon(b, square, 'add')
    expect(a.data).toEqual(b.data)
  })
})
