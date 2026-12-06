/**
 * Masks: one byte per pixel (0 = not selected, 255 = fully selected), at the
 * photo's working-copy resolution. Pure data + helpers with no DOM, so the
 * same code runs on the main thread, in workers and in tests.
 *
 * Used by the paint surfaces (milestone 3) and meant to be reused by the
 * clutter-removal step (tap/brush to erase), so nothing here knows about
 * surfaces or colours.
 */

export interface Mask {
  width: number
  height: number
  data: Uint8Array
}

/** Integer pixel rectangle; `x1`/`y1` are exclusive. */
export interface Rect {
  x0: number
  y0: number
  x1: number
  y1: number
}

export function createMask(width: number, height: number): Mask {
  return { width, height, data: new Uint8Array(width * height) }
}

export function cloneMask(m: Mask): Mask {
  return { width: m.width, height: m.height, data: m.data.slice() }
}

export const emptyRect = (): Rect => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity })
export const isEmptyRect = (r: Rect) => r.x1 <= r.x0 || r.y1 <= r.y0

export function unionRect(a: Rect, b: Rect): Rect {
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }
}

/** Clip to the mask bounds and round outward to whole pixels. */
export function clipRect(r: Rect, width: number, height: number): Rect {
  return {
    x0: Math.max(0, Math.floor(r.x0)),
    y0: Math.max(0, Math.floor(r.y0)),
    x1: Math.min(width, Math.ceil(r.x1)),
    y1: Math.min(height, Math.ceil(r.y1)),
  }
}

/** Copy a rectangle of the mask out (row-major, rect width × height). */
export function readRect(m: Mask, r: Rect): Uint8Array {
  const w = r.x1 - r.x0, h = r.y1 - r.y0
  const out = new Uint8Array(Math.max(0, w) * Math.max(0, h))
  for (let y = 0; y < h; y++) out.set(m.data.subarray((r.y0 + y) * m.width + r.x0, (r.y0 + y) * m.width + r.x1), y * w)
  return out
}

/** Write a rectangle previously read with `readRect`. */
export function writeRect(m: Mask, r: Rect, patch: Uint8Array): void {
  const w = r.x1 - r.x0, h = r.y1 - r.y0
  for (let y = 0; y < h; y++) m.data.set(patch.subarray(y * w, y * w + w), (r.y0 + y) * m.width + r.x0)
}

/** Smallest rectangle where `a` and `b` differ (both the same size), or null if identical. */
export function diffRect(a: Uint8Array, b: Uint8Array, width: number, height: number, within?: Rect): Rect | null {
  const r = within ?? { x0: 0, y0: 0, x1: width, y1: height }
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1
  for (let y = r.y0; y < r.y1; y++) {
    const row = y * width
    for (let x = r.x0; x < r.x1; x++) {
      if (a[row + x] !== b[row + x]) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        y1 = y
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 }
}

/** Bounding box of the selected pixels, or null if the mask is empty. */
export function maskBounds(m: Mask): Rect | null {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1
  const { width, height, data } = m
  for (let y = 0; y < height; y++) {
    const row = y * width
    let first = -1, last = -1
    for (let x = 0; x < width; x++) {
      if (data[row + x]) {
        if (first < 0) first = x
        last = x
      }
    }
    if (first >= 0) {
      if (y0 === Infinity) y0 = y
      y1 = y
      if (first < x0) x0 = first
      if (last > x1) x1 = last
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 }
}

export function isMaskEmpty(m: Mask): boolean {
  const d = m.data
  for (let i = 0; i < d.length; i++) if (d[i]) return false
  return true
}
