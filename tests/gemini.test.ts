import { describe, expect, it } from 'vitest'
import { OUTLINE_GROUPS, boxMask, composeRegions, fillPolygon, friendlyError, kindFor, meanHex, outlinePrompt, parseItems, polygonPixels, polygonsPixels } from '../src/lab/gemini'

describe('Gemini test helpers', () => {
  it('maps Gemini labels to our regions', () => {
    expect(kindFor('wall')).toBe('walls')
    expect(kindFor('Baseboard trim')).toBe('trim')
    expect(kindFor('door casing')).toBe('trim')
    expect(kindFor('door')).toBe('door')
    expect(kindFor('vanity cabinet')).toBe('cabinets')
    expect(kindFor('ceiling')).toBe('ceiling')
    expect(kindFor('mirror')).toBeNull()
  })

  it('reads the list from fenced or wrapped replies', () => {
    const item = { box_2d: [0, 0, 500, 500], mask: [[0, 0], [10, 0], [10, 10]], label: 'wall' }
    expect(parseItems(JSON.stringify([item]))).toHaveLength(1)
    expect(parseItems('Here you go:\n```json\n' + JSON.stringify([item]) + '\n```')).toHaveLength(1)
    expect(parseItems(JSON.stringify({ boxes: [item, { label: 'x' }] }))).toHaveLength(1)
  })

  it('fills a polygon', () => {
    const out = new Uint8Array(10 * 10)
    fillPolygon(out, 10, 10, [[2, 2], [8, 2], [8, 8], [2, 8]])
    expect(out.reduce((a, b) => a + b, 0)).toBe(36)
    expect(out[5 * 10 + 5]).toBe(1)
    expect(out[1 * 10 + 1]).toBe(0)
  })

  it('reads polygon points as whole-photo or box-relative coordinates', () => {
    const box = [200, 400, 600, 800] // ymin xmin ymax xmax
    const abs = polygonPixels({ box_2d: box, mask: [[400, 200], [800, 600], [400, 600]], label: 'wall' }, 1000, 500)
    expect(abs).toEqual([[400, 100], [800, 300], [400, 300]])
    const rel = polygonPixels({ box_2d: box, mask: [[0, 0], [1000, 1000], [0, 1000]], label: 'wall' }, 1000, 500)
    expect(rel).toEqual([[400, 100], [800, 300], [400, 300]])
  })

  it('puts trim and doors on top of walls', () => {
    const w = 4, h = 1
    const wall = Uint8Array.from([1, 1, 1, 1]), door = Uint8Array.from([0, 1, 1, 0])
    const r = composeRegions([{ kind: 'door', mask: door }, { kind: 'walls', mask: wall }], w, h)
    expect(r.find((x) => x.kind === 'walls')!.area).toBe(0.5)
    expect(Array.from(r.find((x) => x.kind === 'door')!.mask)).toEqual([0, 255, 255, 0])
  })

  it('averages the colour under a mask', () => {
    const px = Uint8ClampedArray.from([255, 0, 0, 255, 0, 0, 255, 255])
    expect(meanHex(px, Uint8Array.from([1, 0]))).toBe('#ff0000')
    expect(meanHex(px, Uint8Array.from([0, 0]))).toBeNull()
  })

  it('explains a missing-billing error for photo editing in plain words', () => {
    const err = Object.assign(new Error('Quota exceeded ... limit: 0'), { status: 429 })
    expect(friendlyError(err, true)).toMatch(/billing/)
    expect(friendlyError(err, false)).toMatch(/free limit/)
    expect(friendlyError(Object.assign(new Error('API key not valid'), { status: 400 }), false)).toMatch(/didn’t accept the key/)
  })

  it('keeps the whole entries of an answer that was cut off partway', () => {
    const a = { box_2d: [638, 0, 1000, 298], label: 'cabinet', mask: 'data:image/png;base64,iVBORw0KGgo' }
    const cut = '[\n' + JSON.stringify(a) + ',\n  {"box_2d": [0, 0, 600, 1000], "label": "wall", "mask": "data:image/png;base64,AAAA/+/+/+/+'
    expect(parseItems(cut)).toEqual([a])
    expect(parseItems('[{"box_2d": [0, 0')).toEqual([])
  })

  it('reads a mask made of several polygons', () => {
    const item = { box_2d: [0, 0, 1000, 1000], label: 'wall', mask: [[[0, 0], [500, 0], [500, 500]], [[600, 600], [900, 600], [900, 900]]] }
    expect(polygonsPixels(item, 100, 100)).toHaveLength(2)
    expect(polygonsPixels({ ...item, mask: 'garbage' }, 100, 100)).toEqual([])
  })

  it('falls back to the box', () => {
    const m = boxMask({ box_2d: [0, 500, 500, 1000], label: 'wall', mask: null }, 10, 10)
    expect(m.reduce((a, b) => a + b, 0)).toBe(25)
    expect(m[0 * 10 + 7]).toBe(1)
    expect(m[7 * 10 + 7]).toBe(0)
  })

  it('asks for one group at a time, as polygons', () => {
    expect(OUTLINE_GROUPS.map((g) => g.name)).toContain('walls')
    const p = outlinePrompt(OUTLINE_GROUPS[0])
    expect(p).toMatch(/polygon/)
    expect(p).toMatch(/"wall"/)
  })
})
