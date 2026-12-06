/**
 * Paint any photo of a room with any set of colours, off screen: used by the
 * compare view (one photo, several schemes) and the final room view (every
 * painted photo). Each open photo gets its own renderer slot in the image
 * worker, so the photo being edited isn't disturbed.
 *
 * The photo is prepared as in the editor (clutter removals drawn in, white
 * balance applied when it's on) and scaled down to `maxSide` to save memory
 * on the iPad.
 */
import { db, type Photo, type Surface, type Scheme } from '../projects/db'
import { repo } from '../projects/repo'
import { PaintClient } from '../render/paintClient'
import type { PaintLayerSpec } from '../render/renderer'
import { whiteBalancePixels } from '../workers/imageClient'
import { codeKey, type Catalog } from '../catalog/catalog'
import type { Sheen } from '../color/recolor'
import { applyGains, type Gains } from '../color/whiteBalance'

/** One surface's paint as shown in these views. */
export interface PaintChoice {
  surfaceId: string
  name: string
  colorCode?: string
  sheen: Sheen
}

/** The room's current colours, in paint order. */
export function currentChoices(surfaces: Surface[]): PaintChoice[] {
  return surfaces.map((s) => ({ surfaceId: s.id, name: s.name, colorCode: s.colorCode, sheen: s.sheen }))
}

/** A saved scheme's colours, in the room's paint order (surfaces deleted since are dropped). */
export function schemeChoices(scheme: Scheme, surfaces: Surface[]): PaintChoice[] {
  const byId = new Map(scheme.entries.map((e) => [e.surfaceId, e]))
  return surfaces.map((s) => {
    const e = byId.get(s.id)
    return { surfaceId: s.id, name: s.name, colorCode: e?.colorCode, sheen: e?.sheen ?? s.sheen }
  })
}

export function layersFor(choices: PaintChoice[], catalog: Catalog): PaintLayerSpec[] {
  const out: PaintLayerSpec[] = []
  for (const c of choices) {
    const color = c.colorCode ? catalog.byCode.get(codeKey(c.colorCode)) : undefined
    if (color) out.push({ id: c.surfaceId, hex: color.hex, sheen: c.sheen })
  }
  return out
}

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

/** Scale an RGBA image so its long side is at most `maxSide`. */
function scaleImage(src: HTMLCanvasElement, maxSide: number): HTMLCanvasElement {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height))
  if (k === 1) return src
  const out = canvas(Math.max(1, Math.round(src.width * k)), Math.max(1, Math.round(src.height * k)))
  const ctx = out.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, out.width, out.height)
  return out
}

/** Scale a 0..255 mask to w × h (smooth edges). */
function scaleMask(data: Uint8Array, sw: number, sh: number, w: number, h: number): Uint8Array {
  if (sw === w && sh === h) return data
  const src = canvas(sw, sh)
  const img = new ImageData(sw, sh)
  for (let i = 0, o = 3; i < data.length; i++, o += 4) img.data[o] = data[i]
  src.getContext('2d')!.putImageData(img, 0, 0)
  const out = canvas(w, h)
  const ctx = out.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, w, h)
  src.width = src.height = 0
  const px = ctx.getImageData(0, 0, w, h).data
  out.width = out.height = 0
  const m = new Uint8Array(w * h)
  for (let i = 0, o = 3; i < m.length; i++, o += 4) m[i] = px[o]
  return m
}

/** The photo as the editor shows it (removals drawn in, white balance when on), as a canvas. */
async function preparePhoto(photo: Photo): Promise<HTMLCanvasElement> {
  let blob = photo.edited ?? photo.working
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(blob)
  } catch (first) {
    const fresh = await db.photos.get(photo.id)
    if (!fresh) throw first
    blob = fresh.edited ?? fresh.working
    bmp = await createImageBitmap(blob)
  }
  const c = canvas(bmp.width, bmp.height)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0)
  bmp.close()
  const cleanup = await repo.getCleanup(photo.id)
  if (cleanup && cleanup.width === c.width && cleanup.height === c.height) {
    for (const p of cleanup.patches) {
      try {
        const pb = await createImageBitmap(new Blob([p.png as Uint8Array<ArrayBuffer>], { type: 'image/png' }))
        ctx.drawImage(pb, p.x, p.y)
        pb.close()
      } catch (err) {
        console.warn('A clutter removal could not be drawn', err)
      }
    }
  }
  const wb = await repo.getWhiteBalance(photo.id)
  if (wb && wb.mode !== 'none' && wb.enabled) {
    const data = ctx.getImageData(0, 0, c.width, c.height)
    try {
      const px = await whiteBalancePixels(data.data.slice(), wb.gains)
      ctx.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, c.width, c.height), 0, 0)
    } catch (err) {
      console.warn('White balance failed; showing the uncorrected photo', err)
    }
  }
  return c
}

let nextSlot = 1

/** One photo, ready to be painted with different colours. Call `dispose` when done. */
export class OffscreenPhoto {
  readonly width: number
  readonly height: number
  /** Surfaces that have an area marked in this photo. */
  readonly marked: Set<string>
  private client: PaintClient
  /** The unpainted photo at the render size. */
  readonly base: HTMLCanvasElement
  private disposed = false

  private constructor(client: PaintClient, base: HTMLCanvasElement, marked: Set<string>) {
    this.client = client
    this.base = base
    this.width = base.width
    this.height = base.height
    this.marked = marked
  }

  /**
   * `light`: gains to apply to the photo before painting (matching the room's
   * photos to each other). Paint keeps its own colour: it follows the shading
   * of the adjusted photo.
   */
  static async open(photo: Photo, maxSide = 1600, light: Gains | null = null): Promise<OffscreenPhoto> {
    const full = await preparePhoto(photo)
    const fw = full.width, fh = full.height
    const base = scaleImage(full, maxSide)
    if (base !== full) full.width = full.height = 0
    const w = base.width, h = base.height
    const client = new PaintClient(`aux-${nextSlot++}`)
    const bctx = base.getContext('2d', { willReadFrequently: true })!
    const pixels = bctx.getImageData(0, 0, w, h).data
    if (light && light.some((g) => Math.abs(g - 1) > 1e-3)) {
      applyGains(pixels, light, pixels)
      bctx.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0)
    }
    await client.setBase(pixels, w, h)
    const masks = await repo.loadMasks(photo.id)
    const marked = new Set<string>()
    for (const [id, m] of masks) {
      if (m.width !== fw || m.height !== fh) continue
      marked.add(id)
      await client.setMask(id, scaleMask(m.data, fw, fh, w, h))
    }
    return new OffscreenPhoto(client, base, marked)
  }

  /** The photo painted with these layers, as a new canvas. */
  async render(layers: PaintLayerSpec[]): Promise<HTMLCanvasElement> {
    const shown = layers.filter((l) => this.marked.has(l.id))
    const out = canvas(this.width, this.height)
    if (!shown.length) {
      out.getContext('2d', { willReadFrequently: true })!.drawImage(this.base, 0, 0)
      return out
    }
    const px = await this.client.composite(shown)
    out.getContext('2d', { willReadFrequently: true })!.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, this.width, this.height), 0, 0)
    return out
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.client.release()
    this.base.width = this.base.height = 0
  }
}

/** Free a canvas's memory now (Safari keeps it otherwise until garbage collection). */
export function freeCanvas(c: HTMLCanvasElement | null | undefined): void {
  if (c) c.width = c.height = 0
}
