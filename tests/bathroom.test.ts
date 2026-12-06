import { describe, expect, it } from 'vitest'
import { analyze } from '../src/ml/analyze'
import { H, image, kind, logits, W } from './fixtures/bathroom'

describe('detection in a bathroom the model gets wrong', () => {
  // The fake model calls the tiled shower, the glass door and parts of the vanity and mirror "wall" or "door",
  // as SegFormer did on a real bathroom photo.
  const mid = image()
  const r = analyze({ logits: logits(171, 128), numClasses: 150, lw: 171, lh: 128, mid, mw: W, mh: H, width: W, height: H })
  const region = (k: string) => r.regions.find((g) => g.kind === k)
  const share = (k: string, pred: (x: number, y: number) => boolean) => {
    const m = region(k)!.mask
    let sel = 0, hit = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (m[y * W + x] >= 128) { sel++; if (pred(x, y)) hit++ }
    return hit / sel
  }

  it('keeps tile and glass out of the walls', () => {
    const walls = region('walls')!
    expect(walls).toBeTruthy()
    expect(share('walls', (x, y) => kind(x, y) === 'tile' || kind(x, y) === 'glass')).toBeLessThan(0.01)
    expect(share('walls', (x, y) => kind(x, y) === 'vanity')).toBeLessThan(0.01)
  })

  it('still finds the painted wall and ceiling', () => {
    let wall = 0, got = 0
    const m = region('walls')!.mask
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (kind(x, y) === 'wall') { wall++; if (m[y * W + x] >= 128) got++ }
    expect(got / wall).toBeGreaterThan(0.95)
    expect(share('ceiling', (x, y) => kind(x, y) === 'ceiling')).toBeGreaterThan(0.98)
  })

  it('suggests no door and no trim on the shower', () => {
    expect(region('door')).toBeUndefined()
    expect(region('trim')).toBeUndefined()
  })

  it('paints the wall seen in the mirror, but not the frame or the reflected shower', () => {
    const m = region('walls')!.mask
    let refl = 0, reflGot = 0, tile = 0, tileGot = 0, frame = 0, frameGot = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = kind(x, y), on = m[y * W + x] >= 128
      if (k === 'mirror' && x < 236) { refl++; if (on) reflGot++ }
      if (k === 'mirror' && x > 244) { tile++; if (on) tileGot++ }
      if (k === 'frame') { frame++; if (on) frameGot++ }
    }
    expect(reflGot / refl).toBeGreaterThan(0.85)
    expect(tileGot / tile).toBeLessThan(0.02)
    expect(frameGot / frame).toBeLessThan(0.25)
  })

  it('finds the whole ceiling where the model was unsure', () => {
    const m = region('ceiling')!.mask
    let c = 0, got = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (kind(x, y) === 'ceiling') { c++; if (m[y * W + x] >= 128) got++ }
    expect(got / c).toBeGreaterThan(0.95)
  })

  it('keeps the edge along the shower straight', () => {
    const m = region('walls')!.mask
    let rows = 0, straight = 0
    for (let y = 170; y < 690; y++) {
      let last = -1
      for (let x = 420; x < 560; x++) if (m[y * W + x] >= 128) last = x
      rows++
      if (Math.abs(last - 499) <= 3) straight++
    }
    expect(straight / rows).toBeGreaterThan(0.97)
  })
})
