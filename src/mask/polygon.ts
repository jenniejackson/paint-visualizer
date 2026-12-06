/**
 * Fill a polygon (straight-edged trim, door frames) into a mask with
 * anti-aliased edges: each pixel row is sampled at several heights and
 * horizontal coverage is computed exactly per sample line.
 */
import type { Mask, Rect } from './mask'
import type { BrushMode } from './brush'
import { featherMask } from './feather'

export interface Pt {
  x: number
  y: number
}

const SUB = 5 // sample lines per pixel row

/**
 * Like `fillPolygon`, with the edge softened by `soften` px (a slight
 * feather, so a shape blends like real paint instead of ending in a razor
 * line). `soften` 0 is the plain anti-aliased fill.
 */
export function fillSoftPolygon(m: Mask, pts: Pt[], mode: BrushMode, soften: number): Rect | null {
  if (soften <= 0) return fillPolygon(m, pts, mode)
  if (pts.length < 3) return null
  const pad = 2 * soften + 1
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y)
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - pad), x1 = Math.min(m.width, Math.ceil(Math.max(...xs)) + pad)
  const y0 = Math.max(0, Math.floor(Math.min(...ys)) - pad), y1 = Math.min(m.height, Math.ceil(Math.max(...ys)) + pad)
  if (x1 <= x0 || y1 <= y0) return null
  // Fill into a small scratch mask, blur it, then merge like a brush stroke.
  const w = x1 - x0, h = y1 - y0
  const tmp: Mask = { width: w, height: h, data: new Uint8Array(w * h) }
  if (!fillPolygon(tmp, pts.map((p) => ({ x: p.x - x0, y: p.y - y0 })), 'add')) return null
  const soft = featherMask(tmp, soften).data
  for (let y = 0; y < h; y++) {
    const row = (y + y0) * m.width + x0
    for (let x = 0; x < w; x++) {
      const v = soft[y * w + x]
      if (!v) continue
      const i = row + x
      if (mode === 'add') {
        if (v > m.data[i]) m.data[i] = v
      } else if (255 - v < m.data[i]) m.data[i] = 255 - v
    }
  }
  return { x0, y0, x1, y1 }
}

export function fillPolygon(m: Mask, pts: Pt[], mode: BrushMode): Rect | null {
  if (pts.length < 3) return null
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity
  for (const p of pts) {
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
  }
  const y0 = Math.max(0, Math.floor(minY)), y1 = Math.min(m.height, Math.ceil(maxY))
  const x0 = Math.max(0, Math.floor(minX)), x1 = Math.min(m.width, Math.ceil(maxX))
  if (y1 <= y0 || x1 <= x0) return null
  const w = x1 - x0
  const cover = new Float32Array(w)
  const xs: number[] = []
  const n = pts.length
  for (let y = y0; y < y1; y++) {
    cover.fill(0)
    for (let s = 0; s < SUB; s++) {
      const sy = y + (s + 0.5) / SUB
      xs.length = 0
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const a = pts[i], b = pts[j]
        if ((a.y <= sy && b.y > sy) || (b.y <= sy && a.y > sy)) xs.push(a.x + ((sy - a.y) / (b.y - a.y)) * (b.x - a.x))
      }
      xs.sort((p, q) => p - q)
      // Even-odd spans; add fractional coverage at both ends.
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const L = Math.max(x0, xs[k]), R = Math.min(x1, xs[k + 1])
        if (R <= L) continue
        const li = Math.floor(L), ri = Math.floor(R)
        if (li === ri) {
          if (li - x0 < w) cover[li - x0] += R - L
          continue
        }
        cover[li - x0] += li + 1 - L
        for (let x = li + 1; x < ri; x++) cover[x - x0] += 1
        if (ri < x1) cover[ri - x0] += R - ri
      }
    }
    const row = y * m.width
    for (let x = 0; x < w; x++) {
      const c = cover[x] / SUB
      if (c <= 0) continue
      const v = c >= 1 ? 255 : Math.round(c * 255)
      const i = row + x0 + x
      if (mode === 'add') {
        if (v > m.data[i]) m.data[i] = v
      } else if (255 - v < m.data[i]) m.data[i] = 255 - v
    }
  }
  return { x0, y0, x1, y1 }
}
