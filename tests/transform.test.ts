import { describe, expect, it } from 'vitest'
import { clampView, fitView, imageToScreen, scaleLimits, screenToImage, wheelFactor, zoomAt } from '../src/viewer/transform'

const img = { width: 2000, height: 1000 }
const vp = { width: 1024, height: 768 }

describe('viewer transform', () => {
  it('fits and centres the image', () => {
    const v = fitView(img, vp)
    expect(v.scale).toBeCloseTo((1024 - 24) / 2000)
    expect(v.tx).toBeCloseTo((1024 - 2000 * v.scale) / 2)
    expect(v.ty).toBeCloseTo((768 - 1000 * v.scale) / 2)
  })

  it('zoomAt keeps the point under the finger fixed', () => {
    const v = fitView(img, vp)
    const at = { x: 300, y: 400 }
    const before = screenToImage(v, at)
    const z = zoomAt(v, 2.5, at)
    const after = imageToScreen(z, before)
    expect(after.x).toBeCloseTo(at.x)
    expect(after.y).toBeCloseTo(at.y)
    expect(z.scale).toBeCloseTo(v.scale * 2.5)
  })

  it('screen/image conversions are inverse', () => {
    const v = { scale: 1.7, tx: -120, ty: 33 }
    const p = { x: 412, y: 87 }
    const q = imageToScreen(v, screenToImage(v, p))
    expect(q.x).toBeCloseTo(p.x)
    expect(q.y).toBeCloseTo(p.y)
  })

  it('clamps scale and keeps edges from pulling inside', () => {
    const { min, max } = scaleLimits(img, vp)
    expect(clampView({ scale: min / 10, tx: 0, ty: 0 }, img, vp).scale).toBeCloseTo(min)
    expect(clampView({ scale: max * 10, tx: 0, ty: 0 }, img, vp).scale).toBeCloseTo(max)
    const zoomed = clampView({ scale: 2, tx: 500, ty: 500 }, img, vp)
    expect(zoomed.tx).toBe(0)
    expect(zoomed.ty).toBe(0)
    const far = clampView({ scale: 2, tx: -99999, ty: -99999 }, img, vp)
    expect(far.tx).toBe(1024 - 4000)
    expect(far.ty).toBe(768 - 2000)
  })

  it('wheel factor zooms in for negative delta and handles line mode', () => {
    expect(wheelFactor(-100, 0, false)).toBeGreaterThan(1)
    expect(wheelFactor(100, 0, false)).toBeLessThan(1)
    expect(wheelFactor(3, 1, false)).toBeCloseTo(wheelFactor(48, 0, false))
  })
})
