/**
 * Tap-to-fix for detected surfaces: every outlined piece of the photo can be
 * given another name (or none) with one tap. Pure, so it's tested directly.
 */
import type { RegionKind } from './regions'

export interface Pieces { width: number; height: number; data: Int32Array }
export interface RegionMask { kind: RegionKind; area: number; data: Uint8Array }

/** The piece id under a point of the photo (full working size), or -1. */
export function pieceAt(p: Pieces, width: number, height: number, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= width || y >= height) return -1
  const px = Math.min(p.width - 1, Math.floor((x / width) * p.width))
  const py = Math.min(p.height - 1, Math.floor((y / height) * p.height))
  return p.data[py * p.width + px]
}

/** A full-size mask (0/255) of one piece. */
export function pieceMask(p: Pieces, width: number, height: number, id: number): Uint8Array {
  const out = new Uint8Array(width * height)
  const xs = new Int32Array(width)
  for (let x = 0; x < width; x++) xs[x] = Math.min(p.width - 1, Math.floor(((x + 0.5) / width) * p.width))
  for (let y = 0; y < height; y++) {
    const row = Math.min(p.height - 1, Math.floor(((y + 0.5) / height) * p.height)) * p.width
    for (let x = 0; x < width; x++) if (p.data[row + xs[x]] === id) out[y * width + x] = 255
  }
  return out
}

/** Which region most of a piece is in now (null if none). */
export function pieceKind(masks: RegionMask[], piece: Uint8Array): RegionKind | null {
  let best: RegionKind | null = null, bestCount = 0, size = 0
  for (let i = 0; i < piece.length; i++) if (piece[i]) size++
  for (const m of masks) {
    let c = 0
    for (let i = 0; i < piece.length; i++) if (piece[i] && m.data[i] >= 128) c++
    if (c > bestCount) { bestCount = c; best = m.kind }
  }
  return bestCount > size / 2 ? best : null
}

/** New region masks with the piece moved to `kind` (or to no region). Regions left empty are dropped. */
export function relabelPiece(masks: RegionMask[], piece: Uint8Array, kind: RegionKind | null): RegionMask[] {
  const n = piece.length
  const out = masks.map((m) => ({ kind: m.kind, area: m.area, data: m.data.slice() }))
  if (kind && !out.some((m) => m.kind === kind)) out.push({ kind, area: 0, data: new Uint8Array(n) })
  for (const m of out) {
    const on = m.kind === kind ? 255 : 0
    let count = 0
    for (let i = 0; i < n; i++) {
      if (piece[i]) m.data[i] = on
      if (m.data[i] >= 128) count++
    }
    m.area = count / n
  }
  return out.filter((m) => m.area > 0)
}
