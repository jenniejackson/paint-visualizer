import { describe, expect, it } from 'vitest'
import {
  applyPatch, bounds, dilate, fromChw, growRadius, lamaInpaint, MODEL_SIZE, planCrop, removeArea, resample, shrinkHole, toChwBytes,
  type Inpainter, type Rgba,
} from '../src/cleanup/inpaint'
import { hatchPeriod } from '../src/cleanup/hatch'
import { PaintDB } from '../src/projects/db'
import { makeRepo } from '../src/projects/repo'

/** A plain "floor" with a dark "sock" on it. */
function scene(w: number, h: number, sock: { x0: number; y0: number; x1: number; y1: number }): { photo: Rgba; mask: Uint8Array } {
  const data = new Uint8ClampedArray(w * h * 4)
  const mask = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const inSock = x >= sock.x0 && x < sock.x1 && y >= sock.y0 && y < sock.y1
      const v = inSock ? 30 : 180 + ((x + y) % 2) * 4
      data.set([v, v - 10, v - 20, 255], i * 4)
      if (inSock) mask[i] = 255
    }
  }
  return { photo: { width: w, height: h, data }, mask }
}

/** Stand-in for a model: fills the hole with the average colour around it. */
const averageFill: Inpainter = async (image, hole) => {
  let r = 0, g = 0, b = 0, n = 0
  for (let i = 0; i < hole.length; i++) {
    if (hole[i]) continue
    r += image.data[i * 4]; g += image.data[i * 4 + 1]; b += image.data[i * 4 + 2]; n++
  }
  const out = image.data.slice()
  for (let i = 0; i < hole.length; i++) {
    if (!hole[i]) continue
    out[i * 4] = r / n; out[i * 4 + 1] = g / n; out[i * 4 + 2] = b / n
  }
  return { width: image.width, height: image.height, data: out }
}

describe('clean up: geometry', () => {
  it('grows a mark with round corners', () => {
    const w = 41, h = 41
    const m = new Uint8Array(w * h)
    m[20 * w + 20] = 255
    const d = dilate(m, w, h, 10)
    expect(d[20 * w + 30]).toBe(255) // 10 px right
    expect(d[20 * w + 31]).toBe(0)
    expect(d[30 * w + 30]).toBe(0) // the corner of a square, not of a disc
    expect(d[27 * w + 27]).toBe(255)
  })

  it('crops at least 512 px around small things, and about twice the size of big ones, inside the photo', () => {
    const small = planCrop({ x0: 1000, y0: 700, x1: 1060, y1: 740 }, 2048, 1536)
    expect(small.x1 - small.x0).toBe(MODEL_SIZE)
    expect(small.y1 - small.y0).toBe(MODEL_SIZE)
    expect(small.x0).toBeLessThanOrEqual(1000)
    expect(small.x1).toBeGreaterThanOrEqual(1060)

    const corner = planCrop({ x0: 0, y0: 1500, x1: 30, y1: 1536 }, 2048, 1536)
    expect(corner).toEqual({ x0: 0, y0: 1536 - 512, x1: 512, y1: 1536 })

    const big = planCrop({ x0: 200, y0: 600, x1: 900, y1: 1000 }, 2048, 1536)
    expect(big.x1 - big.x0).toBe(1400)
    expect(big.y1 - big.y0).toBe(1400)
    expect(big.y1).toBeLessThanOrEqual(1536)

    // Bigger than the photo's short side: as tall as the photo.
    const huge = planCrop({ x0: 100, y0: 100, x1: 1500, y1: 1400 }, 2048, 1536)
    expect(huge).toEqual({ x0: 0, y0: 0, x1: 2048, y1: 1536 })
  })

  it('shrinks a hole without losing thin marks', () => {
    const w = 1024, h = 1024
    const hole = new Uint8Array(w * h)
    hole[500 * w + 501] = 255 // a single pixel
    const s = shrinkHole(hole, w, h, 512, 512)
    expect(s[250 * 512 + 250]).toBe(255)
    expect(s.reduce((a, v) => a + (v ? 1 : 0), 0)).toBe(1)
  })

  it('resizes by averaging when shrinking and keeps flat colours exact', () => {
    const src: Rgba = { width: 4, height: 2, data: new Uint8ClampedArray([
      0, 0, 0, 255, 200, 200, 200, 255, 100, 0, 0, 255, 100, 0, 0, 255,
      0, 0, 0, 255, 200, 200, 200, 255, 100, 0, 0, 255, 100, 0, 0, 255,
    ]) }
    const d = resample(src, 2, 1)
    expect(Array.from(d.data)).toEqual([100, 100, 100, 255, 100, 0, 0, 255])
    const up = resample({ width: 1, height: 1, data: new Uint8ClampedArray([10, 20, 30, 255]) }, 3, 3)
    expect(Array.from(up.data.slice(16, 20))).toEqual([10, 20, 30, 255])
  })
})

describe('clean up: removing', () => {
  it('replaces the marked thing (and its edge) and leaves the rest of the photo alone', async () => {
    const w = 800, h = 600
    const sock = { x0: 380, y0: 280, x1: 420, y1: 310 }
    const { photo, mask } = scene(w, h, sock)
    // Mark slightly inside the sock, as a selection hugging its edge might.
    const tight = new Uint8Array(w * h)
    for (let y = sock.y0 + 1; y < sock.y1 - 1; y++) for (let x = sock.x0 + 1; x < sock.x1 - 1; x++) tight[y * w + x] = 255
    const patch = await removeArea(photo, tight, averageFill)
    expect(patch).not.toBeNull()
    const after = { ...photo, data: photo.data.slice() }
    applyPatch(after, patch!)
    // No dark sock pixels left, including its 1 px edge.
    let dark = 0
    for (let i = 0; i < w * h; i++) if (mask[i] && after.data[i * 4] < 120) dark++
    expect(dark).toBe(0)
    // Far from the sock nothing changed.
    const far = (10 * w + 10) * 4
    expect(Array.from(after.data.slice(far, far + 4))).toEqual(Array.from(photo.data.slice(far, far + 4)))
    // The patch is trimmed to the area it changes.
    const grow = growRadius(w, h)
    expect(patch!.image.width).toBeLessThan(sock.x1 - sock.x0 + 2 * grow + 20)
    expect(patch!.x).toBeGreaterThan(sock.x0 - grow - 12)
  })

  it('gives the model a hole bigger than the mark', async () => {
    const w = 600, h = 600
    const { photo, mask } = scene(w, h, { x0: 290, y0: 290, x1: 310, y1: 310 })
    let holeArea = 0
    await removeArea(photo, mask, async (img, hole) => {
      holeArea = hole.reduce((a, v) => a + (v ? 1 : 0), 0)
      return averageFill(img, hole)
    })
    expect(holeArea).toBeGreaterThan(400 * 1.5)
  })

  it('returns nothing when nothing is marked', async () => {
    const { photo } = scene(100, 100, { x0: 0, y0: 0, x1: 0, y1: 0 })
    expect(await removeArea(photo, new Uint8Array(100 * 100), averageFill)).toBeNull()
  })
})

describe('clean up: model input and output', () => {
  it('feeds LaMa a 512 px image with the hole blanked, and maps its output back', async () => {
    const w = 700, h = 700
    const { photo, mask } = scene(w, h, { x0: 300, y0: 300, x1: 400, y1: 400 })
    let seen: { img: Float32Array; mask: Float32Array } | null = null
    const out = await lamaInpaint(photo, mask, async (img, m) => {
      seen = { img, mask: m }
      // A model that answers flat grey, on a 0..255 scale.
      return new Float32Array(3 * 512 * 512).fill(128)
    })
    expect(seen!.img.length).toBe(3 * 512 * 512)
    const c = 256 * 512 + 256
    expect(seen!.mask[c]).toBe(1)
    expect(seen!.img[c]).toBe(0)
    expect(seen!.mask[0]).toBe(0)
    expect(seen!.img[0]).toBeGreaterThan(0.6)
    expect(out.width).toBe(w)
    expect(out.data[(350 * w + 350) * 4]).toBe(128)
  })

  it('accepts 0..1 or 0..255 output and rejects broken output', () => {
    expect(fromChw(new Float32Array(12).fill(0.5), 2, 2).data[0]).toBe(128)
    expect(fromChw(new Float32Array(12).fill(200), 2, 2).data[0]).toBe(200)
    expect(() => fromChw(new Float32Array(12).fill(NaN), 2, 2)).toThrow()
    expect(() => fromChw(new Float32Array(12), 2, 2)).toThrow()
  })

  it('converts to channel-first bytes for MI-GAN', () => {
    const img: Rgba = { width: 2, height: 1, data: new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]) }
    expect(Array.from(toChwBytes(img))).toEqual([1, 4, 2, 5, 3, 6])
  })

  it('finds bounds', () => {
    const m = new Uint8Array(25)
    m[7] = 255; m[18] = 10
    expect(bounds(m, 5, 5)).toEqual({ x0: 2, y0: 1, x1: 4, y1: 4 })
  })

  it('hatches at a size that reads at any zoom', () => {
    expect(hatchPeriod(2048, 1536)).toBe(15)
    expect(hatchPeriod(300, 200)).toBe(8)
  })
})

describe('clean up: storage', () => {
  const bytes = (n: number) => new Uint8Array(n).fill(7)
  const patch = { x: 1, y: 2, width: 3, height: 4, png: bytes(10), before: bytes(5), after: bytes(5), model: 'lama' }

  it('adds removals in order, undoes the last one and restores the original', async () => {
    const db = new PaintDB(`test-${Math.random()}`)
    const repo = makeRepo(db)
    const p = await repo.createProject('Bathroom')
    const photo = await repo.addPhoto({
      projectId: p.id, name: 'a', kind: 'photo', original: new Blob(['o']), working: new Blob(['w']), thumb: new Blob(['t']),
      width: 2048, height: 1536, originalWidth: 4032, originalHeight: 3024,
    })
    await repo.addCleanupPatch(photo.id, 2048, 1536, patch)
    await repo.addCleanupPatch(photo.id, 2048, 1536, { ...patch, x: 9 })
    let c = await repo.getCleanup(photo.id)
    expect(c!.patches.map((q) => q.x)).toEqual([1, 9])
    expect(Array.from(c!.patches[0].png)).toEqual(Array(10).fill(7))
    await repo.undoCleanupPatch(photo.id)
    c = await repo.getCleanup(photo.id)
    expect(c!.patches.map((q) => q.x)).toEqual([1])
    await repo.undoCleanupPatch(photo.id)
    expect(await repo.getCleanup(photo.id)).toBeUndefined()

    await repo.addCleanupPatch(photo.id, 2048, 1536, patch)
    await repo.clearCleanup(photo.id)
    expect(await repo.getCleanup(photo.id)).toBeUndefined()

    // Deleting the photo deletes its removals; the photo record itself is never rewritten.
    await repo.addCleanupPatch(photo.id, 2048, 1536, patch)
    expect((await db.photos.get(photo.id))!.edited).toBeUndefined()
    await repo.deletePhoto(photo.id)
    expect(await repo.getCleanup(photo.id)).toBeUndefined()
  })

  it('ignores removals for a photo that was deleted meanwhile', async () => {
    const db = new PaintDB(`test-${Math.random()}`)
    const repo = makeRepo(db)
    await repo.addCleanupPatch('gone', 10, 10, patch)
    expect(await repo.getCleanup('gone')).toBeUndefined()
  })
})
