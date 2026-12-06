import { describe, expect, it } from 'vitest'
import { boxMean, domainTransform, guidedFilter, probToMask, resizeFloat } from '../src/mask/refine'
import { analyze, detectTrim, distanceFrom, squareUp, straightenBoundary } from '../src/ml/analyze'
import { G } from '../src/ml/regions'
import { bestMask, selectionMask } from '../src/ml/selectMask'
import { segmentInputSize, fitLong } from '../src/ml/client'
import { MaskHistory, createMask } from '../src/mask'

// A synthetic room, W × H: ceiling, beige walls, wood floor, white baseboard,
// a blue-gray door with white casing.
const W = 240, H = 180
const CEIL_Y = 36, FLOOR_Y = 144, BASE = 7
const DOOR = { x0: 150, x1: 195, y0: 50, y1: FLOOR_Y }, CASE = 5
const COLORS = {
  ceiling: [232, 232, 230], wall: [196, 176, 146], floor: [118, 80, 50], trim: [246, 246, 244], door: [120, 136, 160],
} as const

type Kind = keyof typeof COLORS
function truth(x: number, y: number): Kind {
  if (y < CEIL_Y) return 'ceiling'
  if (y >= FLOOR_Y) return 'floor'
  if (x >= DOOR.x0 && x < DOOR.x1 && y >= DOOR.y0) return 'door'
  const nearDoor = x >= DOOR.x0 - CASE && x < DOOR.x1 + CASE && y >= DOOR.y0 - CASE
  if (nearDoor || y >= FLOOR_Y - BASE) return 'trim'
  return 'wall'
}

function room(): Uint8ClampedArray {
  const px = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = COLORS[truth(x, y)]
    const shade = 1 - 0.1 * (x / W) // gentle lighting gradient
    const i = (y * W + x) * 4
    px[i] = c[0] * shade; px[i + 1] = c[1] * shade; px[i + 2] = c[2] * shade; px[i + 3] = 255
  }
  return px
}

/** Fake SegFormer logits at a quarter size: confident, blocky, and trim labelled as wall (as ADE20K does). */
function logitsFor(lw: number, lh: number): Float32Array {
  const C = 150, n = lw * lh
  const out = new Float32Array(C * n)
  const cls: Record<Kind, number> = { ceiling: 5, wall: 0, floor: 3, door: 14, trim: 0 }
  for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
    const k = truth(Math.floor(((x + 0.5) * W) / lw), Math.floor(((y + 0.5) * H) / lh))
    out[cls[k] * n + y * lw + x] = 8
  }
  return out
}

describe('edge refinement', () => {
  it('box mean of a constant is that constant, including at the borders', () => {
    const src = new Float32Array(30 * 20).fill(0.7)
    const m = boxMean(src, 30, 20, 4)
    for (const v of m) expect(v).toBeCloseTo(0.7, 5)
  })

  it('guided filter snaps a blurry edge to the guide image edge', () => {
    const w = 60, h = 10
    const guide = new Float32Array(w * h), p = new Float32Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      guide[y * w + x] = x < 30 ? 0.1 : 0.9
      p[y * w + x] = Math.min(1, Math.max(0, (x - 22) / 16)) // edge smeared over 16 px
    }
    const q = guidedFilter(guide, p, w, h, 6, 1e-3)
    const row = 5 * w
    expect(q[row + 27]).toBeLessThan(0.3)
    expect(q[row + 32]).toBeGreaterThan(0.7)
  })

  it('resizes and thresholds into a soft-edged mask', () => {
    const p = Float32Array.from([0, 1, 0, 1])
    const up = resizeFloat(p, 2, 2, 4, 4)
    expect(up[0]).toBe(0)
    expect(up[3]).toBe(1)
    const m = probToMask(Float32Array.from([0, 0.5, 1]), 3, 1, 3, 1)
    expect([...m]).toEqual([0, 128, 255])
  })

  it('edge-aware smoothing spreads within a region but stops at a colour edge', () => {
    const w = 80, h = 4
    const guide = new Float32Array(w * h), p = new Float32Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      guide[y * w + x] = x < 40 ? 20 : 80
      p[y * w + x] = x === 10 ? 1 : 0 // one confident pixel on the left
    }
    const before = p.slice()
    domainTransform([guide], [p], w, h, 20, 5)
    expect(p[2 * w + 25]).toBeGreaterThan(0.005) // spread across the left region
    expect(p[2 * w + 45]).toBeLessThan(p[2 * w + 35] / 50) // but not past the edge at x = 40
    expect(before[10]).toBe(1)
  })

  it('straightens a wobbly ceiling line and squares up a door', () => {
    const w = 120, h = 90, n = w * h
    const labels = new Uint8Array(n)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const wobble = Math.round(3 * Math.sin(x / 4))
      labels[y * w + x] = y < 30 + wobble ? G.ceiling : G.walls
      const dw = Math.round(2 * Math.sin(y / 3))
      if (x >= 70 + dw && x < 95 - dw && y >= 45) labels[y * w + x] = G.door
    }
    const probs = Array.from({ length: 7 }, (_, g) => Float32Array.from(labels, (l) => (l === g ? 1 : 0)))
    straightenBoundary(labels, probs, w, h, G.ceiling, G.walls)
    squareUp(labels, probs, w, h, G.door)
    // The ceiling edge is now (nearly) level.
    const edgeAt = (x: number) => { for (let y = 0; y < h; y++) if (labels[y * w + x] !== G.ceiling) return y; return -1 }
    const ys = [10, 20, 30, 40, 50].map(edgeAt)
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(2) // was 6 (±3 wobble)
    // The door's sides are straight.
    const leftAt = (y: number) => { for (let x = 0; x < w; x++) if (labels[y * w + x] === G.door) return x; return -1 }
    const xs = [50, 55, 60, 65, 70, 75, 80].map(leftAt)
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(1)
  })

  it('chamfer distance is close to Euclidean', () => {
    const w = 21, h = 21, seeds = new Uint8Array(w * h)
    seeds[10 * w + 10] = 1
    const d = distanceFrom(seeds, w, h)
    expect(d[10 * w + 20]).toBeCloseTo(10, 0)
    expect(d[20 * w + 20]).toBeGreaterThan(13)
    expect(d[20 * w + 20]).toBeLessThan(15)
  })
})

describe('surface detection', () => {
  const px = room()
  const result = analyze({ logits: logitsFor(60, 45), numClasses: 150, lw: 60, lh: 45, mid: px, mw: W, mh: H, width: W * 2, height: H * 2 })
  const region = (k: string) => result.regions.find((r) => r.kind === k)
  const at = (k: string, x: number, y: number) => region(k)!.mask[(y * 2) * (W * 2) + x * 2]

  it('finds walls, ceiling, floor and the door', () => {
    expect(region('walls')).toBeTruthy()
    expect(region('ceiling')).toBeTruthy()
    expect(region('floor')).toBeTruthy()
    expect(region('door')).toBeTruthy()
    expect(at('walls', 60, 90)).toBe(255)
    expect(at('ceiling', 60, 10)).toBe(255)
    expect(at('door', 170, 100)).toBe(255)
    expect(at('walls', 170, 100)).toBe(0)
  })

  it('finds the baseboard and door casing as trim, and takes it out of the walls', () => {
    expect(result.trim.found).toBe(true)
    expect(at('trim', 60, FLOOR_Y - 3)).toBe(255) // baseboard
    expect(at('trim', DOOR.x0 - 2, 100)).toBe(255) // casing leg
    expect(at('walls', 60, FLOOR_Y - 3)).toBe(0)
    expect(at('trim', 60, 90)).toBe(0) // not mid-wall
    expect(at('trim', 60, FLOOR_Y + 10)).toBe(0) // not the floor
  })

  it('reports trim as unfindable when it is the same colour as the walls', () => {
    const same = room()
    for (let i = 0; i < W * H; i++) {
      const y = Math.floor(i / W), x = i % W
      if (truth(x, y) === 'trim') { const j = i * 4; same[j] = 190; same[j + 1] = 171; same[j + 2] = 142 }
    }
    const labels = new Uint8Array(W * H)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = truth(x, y)
      labels[y * W + x] = k === 'ceiling' ? G.ceiling : k === 'floor' ? G.floor : k === 'door' ? G.door : G.walls
    }
    const r = detectTrim(labels, same, W, H)
    expect(r.found).toBe(false)
  })
})

describe('tap-to-select masks', () => {
  it('picks the highest-scoring mask', () => {
    expect(bestMask([0.2, 0.9, 0.5])).toBe(1)
  })

  it('crops SAM padding and scales to the photo', () => {
    // Photo 200 × 100 → SAM input 1024 × 512 (padded to 1024²); 256² logits, valid area 256 × 128.
    const size = 256, logits = new Float32Array(size * size).fill(-10)
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) logits[y * size + x] = 10 // left half of the photo
    const mid = new Uint8ClampedArray(200 * 100 * 4)
    for (let i = 0; i < 200 * 100; i++) { const v = i % 200 < 100 ? 40 : 220; mid.set([v, v, v, 255], i * 4) }
    const m = selectionMask({ logits, size, reshapedW: 1024, reshapedH: 512, mid, mw: 200, mh: 100, width: 400, height: 200 })
    expect(m.length).toBe(400 * 200)
    expect(m[100 * 400 + 50]).toBe(255)
    expect(m[100 * 400 + 350]).toBe(0)
    expect(m[100 * 400 + 190]).toBe(255)
    expect(m[100 * 400 + 210]).toBe(0)
  })
})

describe('model input sizes', () => {
  it('uses a 512 short side and caps panoramas', () => {
    expect(segmentInputSize(2048, 1536)).toEqual([853, 640])
    expect(segmentInputSize(4096, 1000)).toEqual([1280, 313])
    expect(fitLong(2048, 1536, 1024)).toEqual([1024, 768])
    expect(fitLong(800, 600, 1024)).toEqual([800, 600])
  })
})

describe('grouped undo', () => {
  it('undoes several masks as one step', () => {
    const h = new MaskHistory<string>()
    const a = createMask(4, 4), b = createMask(4, 4)
    const ba = a.data.slice(), bb = b.data.slice()
    a.data.fill(255); b.data.fill(9)
    const r = { x0: 0, y0: 0, x1: 4, y1: 4 }
    h.pushStep([h.makeEdit('a', a, ba, r), h.makeEdit('b', b, bb, r)])
    const masks = new Map([['a', a], ['b', b]])
    expect(h.undoStep((k) => masks.get(k))!.length).toBe(2)
    expect(a.data[0]).toBe(0)
    expect(b.data[0]).toBe(0)
    h.redoStep((k) => masks.get(k))
    expect(b.data[5]).toBe(9)
  })
})

describe('trim shape', () => {
  it('keeps a thin baseboard but not a pale patch of floor', () => {
    const w = 200, h = 150, n = w * h
    const rgba = new Uint8ClampedArray(n * 4), labels = new Uint8Array(n)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      let c = [196, 176, 146] // wall
      labels[i] = G.walls
      if (y >= 94 && y < 100) c = [246, 246, 244] // baseboard
      if (y >= 100) { c = [118, 80, 50]; labels[i] = G.floor }
      if (y >= 88 && y < 112 && x >= 20 && x < 80) c = [246, 246, 244] // a pale towel hanging down the wall onto the floor
      rgba.set([...c, 255], i * 4)
    }
    const t = detectTrim(labels, rgba, w, h)
    expect(t.found).toBe(true)
    if (!t.found) return
    expect(t.mask[96 * w + 150]).toBe(1)
    expect(t.mask[97 * w + 50]).toBe(0)
    expect(t.mask[103 * w + 50]).toBe(0)
  })
})
