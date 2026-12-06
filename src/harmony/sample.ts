/**
 * Reading colours out of the room photo or a close-up for harmony
 * suggestions. Works on a small copy (at most SAMPLE_SIZE pixels on the long
 * side), so it costs well under a megabyte even for big photos on iPad.
 */
import { dominantColors, samplePixels, type Dominant } from '../color/extract'
import { pointInPolygon } from './geometry'

export const SAMPLE_SIZE = 360

export function shrink(source: CanvasImageSource, width: number, height: number): { data: Uint8ClampedArray; w: number; h: number } | null {
  const scale = Math.min(1, SAMPLE_SIZE / Math.max(width, height))
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale))
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(source, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h).data
  c.width = c.height = 0
  return { data, w, h }
}

/** Dominant colours of the photo where `mask` (photo-sized, 0..255) is set, or of all of it. */
export function colorsInMask(source: CanvasImageSource, width: number, height: number, mask: Uint8Array | null): Dominant[] {
  const small = shrink(source, width, height)
  if (!small) return []
  let m: Uint8Array | null = null
  if (mask) {
    m = new Uint8Array(small.w * small.h)
    for (let y = 0; y < small.h; y++) {
      const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / small.h))
      for (let x = 0; x < small.w; x++) m[y * small.w + x] = mask[sy * width + Math.min(width - 1, Math.floor(((x + 0.5) * width) / small.w))]
    }
  }
  return dominantColors(samplePixels(small.data, small.w, small.h, m))
}

/** Dominant colours inside a polygon (in source pixels), or of the whole image without one. */
export function colorsInPolygon(source: CanvasImageSource, width: number, height: number, poly: { x: number; y: number }[] | null): Dominant[] {
  const small = shrink(source, width, height)
  if (!small) return []
  let m: Uint8Array | null = null
  if (poly && poly.length >= 3) {
    const sx = small.w / width, sy = small.h / height
    const p = poly.map((q) => ({ x: q.x * sx, y: q.y * sy }))
    m = new Uint8Array(small.w * small.h)
    for (let y = 0; y < small.h; y++) for (let x = 0; x < small.w; x++) if (pointInPolygon(x + 0.5, y + 0.5, p)) m[y * small.w + x] = 255
  }
  return dominantColors(samplePixels(small.data, small.w, small.h, m))
}

/** A small JPEG (as bytes) of part of an image, for the list of close-ups. */
export async function thumbBytes(source: CanvasImageSource, box: { x: number; y: number; w: number; h: number }, size = 96): Promise<Uint8Array | undefined> {
  const c = document.createElement('canvas')
  const s = size / Math.max(box.w, box.h)
  c.width = Math.max(1, Math.round(box.w * s))
  c.height = Math.max(1, Math.round(box.h * s))
  c.getContext('2d')?.drawImage(source, box.x, box.y, box.w, box.h, 0, 0, c.width, c.height)
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.8))
  return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined
}
