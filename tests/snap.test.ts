import { describe, expect, it } from 'vitest'
import { createMask, snapCorner, type Mask } from '../src/mask'

/** A 100×100 mask filled where x < 50 (a wall ending at a straight vertical edge). */
function leftHalf(): Mask {
  const m = createMask(100, 100)
  for (let y = 0; y < 100; y++) for (let x = 0; x < 50; x++) m.data[y * 100 + x] = 255
  return m
}
/** A filled 40×30 rectangle at (20, 20) (a door). */
function rect(): Mask {
  const m = createMask(100, 100)
  for (let y = 20; y < 50; y++) for (let x = 20; x < 60; x++) m.data[y * 100 + x] = 255
  return m
}

describe('shape corner snapping', () => {
  it('snaps onto a nearby straight edge of another area', () => {
    const s = snapCorner({ x: 55, y: 40 }, 8, [leftHalf()])
    expect(s?.kind).toBe('edge')
    expect(s!.pt.x).toBeCloseTo(49.5)
    expect(s!.pt.y).toBe(40)
  })

  it('prefers a nearby corner of an area over a plain edge', () => {
    const s = snapCorner({ x: 63, y: 46 }, 8, [rect()])
    expect(s?.kind).toBe('corner')
    expect(s!.pt.x).toBeGreaterThan(57)
    expect(s!.pt.y).toBeGreaterThan(47)
  })

  it('leaves a corner alone when nothing is in reach', () => {
    expect(snapCorner({ x: 85, y: 85 }, 8, [rect()])).toBeNull()
  })

  it("snaps to the photo's edges and corners", () => {
    const size = { width: 100, height: 100 }
    expect(snapCorner({ x: 3, y: 50 }, 8, [], [], size)).toEqual({ pt: { x: 0, y: 50 }, kind: 'edge' })
    expect(snapCorner({ x: 96, y: 4 }, 8, [], [], size)).toEqual({ pt: { x: 100, y: 0 }, kind: 'corner' })
  })

  it('snaps onto another corner of the shape first', () => {
    const s = snapCorner({ x: 54, y: 40 }, 8, [leftHalf()], [{ x: 57, y: 42 }])
    expect(s).toEqual({ pt: { x: 57, y: 42 }, kind: 'point' })
  })
})
