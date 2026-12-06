/**
 * Fill a polygon (straight-edged trim, door frames) into a mask with
 * anti-aliased edges: each pixel row is sampled at several heights and
 * horizontal coverage is computed exactly per sample line.
 */
import type { Mask, Rect } from './mask'
import type { BrushMode } from './brush'

export interface Pt {
  x: number
  y: number
}

const SUB = 5 // sample lines per pixel row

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
