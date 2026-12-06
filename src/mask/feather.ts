/**
 * Soften mask edges slightly so paint blends into neighbouring surfaces
 * instead of ending in a hard line. A separable box blur (two passes give a
 * near-Gaussian falloff). Smarter, edge-aware refinement comes with the AI
 * selection tools in milestone 4.
 */
import type { Mask } from './mask'

function boxPass(src: Uint8Array, dst: Uint8Array, w: number, h: number, r: number, horizontal: boolean): void {
  const len = horizontal ? w : h, lines = horizontal ? h : w
  const step = horizontal ? 1 : w
  const div = 2 * r + 1
  for (let l = 0; l < lines; l++) {
    const base = horizontal ? l * w : l
    let acc = 0
    for (let k = -r; k <= r; k++) acc += src[base + Math.min(len - 1, Math.max(0, k)) * step]
    for (let i = 0; i < len; i++) {
      dst[base + i * step] = Math.round(acc / div)
      const out = Math.max(0, i - r), inn = Math.min(len - 1, i + r + 1)
      acc += src[base + inn * step] - src[base + out * step]
    }
  }
}

/** Returns a new, feathered mask. `radius` 0 returns a copy. */
export function featherMask(m: Mask, radius = 1): Mask {
  const out = m.data.slice()
  if (radius <= 0) return { ...m, data: out }
  const tmp = new Uint8Array(out.length)
  for (let pass = 0; pass < 2; pass++) {
    boxPass(out, tmp, m.width, m.height, radius, true)
    boxPass(tmp, out, m.width, m.height, radius, false)
  }
  return { width: m.width, height: m.height, data: out }
}
