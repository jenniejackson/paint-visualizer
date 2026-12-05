/**
 * Make the working copy and thumbnail from a decoded image.
 * Runs in the image worker (OffscreenCanvas) or, as a fallback, on the main
 * thread with regular canvases; the canvas factory hides the difference.
 */
import { MAX_CANVAS_PIXELS, THUMB_LONG_EDGE, fitLongEdge, halvingSteps, workingSize, type PhotoKind } from './sizing'
import { orientationTransform, orientedSize } from './orientation'

export type AnyCanvas = OffscreenCanvas | HTMLCanvasElement
export interface CanvasKit {
  create(width: number, height: number): AnyCanvas
  toBlob(canvas: AnyCanvas, type: string, quality: number): Promise<Blob>
}

export interface ProcessOptions {
  /** EXIF orientation to apply manually (1 = none; use 1 when the browser already applied it). */
  orientation: number
}

export interface ProcessedPhoto {
  working: Blob
  thumb: Blob
  width: number
  height: number
  originalWidth: number
  originalHeight: number
  kind: PhotoKind
}

function ctx2d(c: AnyCanvas) {
  const ctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
  if (!ctx) throw new Error('Canvas 2D is not available')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  return ctx
}

function release(c: AnyCanvas) {
  // Free GPU/bitmap memory promptly; matters on iPad.
  c.width = 0
  c.height = 0
}

function downscale(kit: CanvasKit, src: AnyCanvas, w: number, h: number, toW: number, toH: number): AnyCanvas {
  let cur = src, cw = w, ch = h
  for (const step of halvingSteps(w, h, toW, toH)) {
    const next = kit.create(step.width, step.height)
    ctx2d(next).drawImage(cur, 0, 0, cw, ch, 0, 0, step.width, step.height)
    if (cur !== src) release(cur)
    cur = next
    cw = step.width
    ch = step.height
  }
  return cur
}

export async function processBitmap(bmp: ImageBitmap, opts: ProcessOptions, kit: CanvasKit): Promise<ProcessedPhoto> {
  const upright = orientedSize(opts.orientation, bmp.width, bmp.height)
  const target = workingSize(upright.width, upright.height)

  // First draw: upright, halved only as much as needed to stay under the
  // canvas pixel limit (e.g. 48 MP originals).
  let fw = upright.width, fh = upright.height
  while (fw * fh > MAX_CANVAS_PIXELS) {
    fw = Math.round(fw / 2)
    fh = Math.round(fh / 2)
  }
  const first = kit.create(fw, fh)
  const fctx = ctx2d(first)
  const sx = fw / upright.width, sy = fh / upright.height
  const [a, b, c, d, e, f] = orientationTransform(opts.orientation, bmp.width, bmp.height)
  fctx.setTransform(a * sx, b * sy, c * sx, d * sy, e * sx, f * sy)
  fctx.drawImage(bmp, 0, 0)
  fctx.setTransform(1, 0, 0, 1, 0, 0)

  const working = downscale(kit, first, fw, fh, target.width, target.height)
  const workingBlob = await kit.toBlob(working, 'image/jpeg', 0.92)

  const t = fitLongEdge(target.width, target.height, THUMB_LONG_EDGE)
  const thumb = downscale(kit, working, target.width, target.height, t.width, t.height)
  const thumbBlob = await kit.toBlob(thumb, 'image/jpeg', 0.8)

  if (first !== working) release(first)
  release(working)
  release(thumb)

  return {
    working: workingBlob,
    thumb: thumbBlob,
    width: target.width,
    height: target.height,
    originalWidth: upright.width,
    originalHeight: upright.height,
    kind: target.kind,
  }
}

export const offscreenKit: CanvasKit = {
  create: (w, h) => new OffscreenCanvas(w, h),
  toBlob: (c, type, quality) => (c as OffscreenCanvas).convertToBlob({ type, quality }),
}

export const domKit: CanvasKit = {
  create: (w, h) => {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    return c
  },
  toBlob: (c, type, quality) =>
    new Promise((resolve, reject) =>
      (c as HTMLCanvasElement).toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode image'))), type, quality),
    ),
}
