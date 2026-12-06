/**
 * Experimental "sharp" detection: Segment Anything draws the outlines, a
 * room-recognition model (SegFormer, ADE20K) names them.
 *
 * 1. Segment Anything is prompted with a grid of points over the photo and
 *    returns, for each, up to three candidate masks (part, object, whole).
 *    Confident, stable ones are kept.
 * 2. The masks are painted onto one map, largest first, so each pixel ends up
 *    in the smallest mask that covers it: a picture on a wall is its own
 *    piece, the wall around it another.
 * 3. Each piece is named by SegFormer's average guess over it (or, when the
 *    piece is clearly a mix, pixel by pixel). Patterned pieces (tile, wood)
 *    aren't suggested as paint. Pieces inside a mirror that are the colour of
 *    the walls or ceiling are their reflection and count as them.
 * 4. Trim and full-size masks as in `analyze`.
 *
 * Pure (no DOM, no model), so it runs in a worker and in tests.
 */
import { boxMean } from '../mask/refine'
import {
  components, detectTrim, distanceFrom, edgeDensity, finishRegions, labPlanes, MAX_PAINT_EDGES, paintColours, PAINT_TOL,
  type AnalyzeResult, type Lab3,
} from './analyze'
import { G } from './regions'

/** One candidate mask from Segment Anything: logits on a size × size grid stretched over the whole photo. */
export interface SamCandidate {
  /** Only the sign and the in-between values for smooth edges matter, so a scaled Int8Array works too. */
  logits: ArrayLike<number>
  size: number
  /** The model's own estimate of the mask's quality (IoU), 0..1. */
  score: number
  /** Already passed `keepCandidate` (e.g. checked in the worker before shrinking the logits). */
  checked?: boolean
}

/** Prompt points: centres of an n × n grid, as fractions of width and height. */
export function pointGrid(n: number): [number, number][] {
  const pts: [number, number][] = []
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) pts.push([(x + 0.5) / n, (y + 0.5) / n])
  return pts
}

/** How much a mask changes if its threshold moves by ±offset: 1 = a crisp, certain mask. */
export function stabilityScore(logits: ArrayLike<number>, offset = 1): number {
  let hi = 0, lo = 0
  for (let i = 0; i < logits.length; i++) {
    if (logits[i] > offset) hi++
    if (logits[i] > -offset) lo++
  }
  return lo ? hi / lo : 0
}

/**
 * The grid's points, coarse to fine: every 4th row and column first, then every
 * 2nd, then the rest. With `Coverage`, later points that fall well inside an
 * outline already found can be skipped, which saves most of the decoding.
 */
export function coarseToFine(n: number): [number, number][] {
  const level = (i: number) => (i % 4 === 0 ? 0 : i % 2 === 0 ? 1 : 2)
  return pointGrid(n)
    .map((p, k) => ({ p, l: Math.max(level(k % n), level(Math.floor(k / n))), k }))
    .sort((a, b) => a.l - b.l || a.k - b.k)
    .map((e) => e.p)
}

/** Which parts of the photo are already well inside a confident outline (on a coarse 64 × 64 grid). */
export class Coverage {
  readonly cells = new Uint8Array(64 * 64)
  /** Marks a kept outline's interior. Huge outlines (over 40% of the photo) don't count: they may be two things merged. */
  mark(c: SamCandidate) {
    const s = c.size, inside = new Uint8Array(64 * 64)
    let area = 0
    for (let i = 0; i < c.logits.length; i++) if (c.logits[i] > 0) area++
    if (area > c.logits.length * 0.4) return
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      const sx = Math.min(s - 1, Math.floor(((x + 0.5) / 64) * s)), sy = Math.min(s - 1, Math.floor(((y + 0.5) / 64) * s))
      inside[y * 64 + x] = c.logits[sy * s + sx] > 0 ? 1 : 0
    }
    // Only cells whose neighbours are inside too: points near an edge still get their own outline.
    for (let y = 1; y < 63; y++) for (let x = 1; x < 63; x++) {
      const i = y * 64 + x
      if (inside[i] && inside[i - 1] && inside[i + 1] && inside[i - 64] && inside[i + 64]) this.cells[i] = 1
    }
  }
  covers(fx: number, fy: number): boolean {
    return this.cells[Math.min(63, Math.floor(fy * 64)) * 64 + Math.min(63, Math.floor(fx * 64))] === 1
  }
}

export const MIN_SCORE = 0.7
export const MIN_STABILITY = 0.85

/** Keep confident, stable masks of a useful size (not specks, not "the whole photo"). */
export function keepCandidate(c: SamCandidate): boolean {
  if (c.score < MIN_SCORE) return false
  let area = 0
  for (let i = 0; i < c.logits.length; i++) if (c.logits[i] > 0) area++
  const share = area / c.logits.length
  if (share < 0.0004 || share > 0.6) return false
  return stabilityScore(c.logits) >= MIN_STABILITY
}

/**
 * Paints the masks (upsampled to w × h with smooth, bilinear edges) onto one
 * map of piece ids, largest first, so smaller masks win. -1 = not covered.
 */
export function composePieces(cands: SamCandidate[], w: number, h: number): { pieces: Int32Array; count: number } {
  const pieces = new Int32Array(w * h).fill(-1)
  const withArea = cands.map((c) => {
    let area = 0, x0 = c.size, x1 = -1, y0 = c.size, y1 = -1
    for (let y = 0; y < c.size; y++) for (let x = 0; x < c.size; x++) {
      if (c.logits[y * c.size + x] <= 0) continue
      area++
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
    }
    return { c, area, x0, x1, y0, y1 }
  }).filter((m) => m.area > 0).sort((a, b) => b.area - a.area)
  withArea.forEach(({ c, x0, x1, y0, y1 }, id) => {
    const s = c.size
    // Pixel bounds of the mask's box, one low-res cell of margin for the interpolated edge.
    const px0 = Math.max(0, Math.floor(((x0 - 1) / s) * w)), px1 = Math.min(w - 1, Math.ceil(((x1 + 2) / s) * w))
    const py0 = Math.max(0, Math.floor(((y0 - 1) / s) * h)), py1 = Math.min(h - 1, Math.ceil(((y1 + 2) / s) * h))
    for (let y = py0; y <= py1; y++) {
      const fy = Math.min(s - 1, Math.max(0, ((y + 0.5) / h) * s - 0.5))
      const iy = Math.floor(fy), ty = fy - iy, iy1 = Math.min(s - 1, iy + 1)
      for (let x = px0; x <= px1; x++) {
        const fx = Math.min(s - 1, Math.max(0, ((x + 0.5) / w) * s - 0.5))
        const ix = Math.floor(fx), tx = fx - ix, ix1 = Math.min(s - 1, ix + 1)
        const v = (c.logits[iy * s + ix] * (1 - tx) + c.logits[iy * s + ix1] * tx) * (1 - ty)
          + (c.logits[iy1 * s + ix] * (1 - tx) + c.logits[iy1 * s + ix1] * tx) * ty
        if (v > 0) pieces[y * w + x] = id
      }
    }
  })
  // Renumber to the ids actually left on the map.
  const remap = new Int32Array(withArea.length).fill(-1)
  let count = 0
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i]
    if (p < 0) continue
    if (remap[p] < 0) remap[p] = count++
    pieces[i] = remap[p]
  }
  return { pieces, count }
}

export interface SharpInput {
  /** Group probabilities (walls, ceiling, door, floor, window, cabinets, other) at mw × mh. */
  probs: Float32Array[]
  /** Probability of "mirror" at mw × mh. */
  mirror: Float32Array
  mid: ArrayLike<number>
  mw: number
  mh: number
  width: number
  height: number
  candidates: SamCandidate[]
  /** Also return the map of pieces (for showing outlines). */
  keepPieces?: boolean
}

/** A piece is named as a whole unless another named group (not "other") gets at least this share of its pixels. */
const MIXED = 0.25
/** Pieces smaller than this share of the photo are slivers between masks: named pixel by pixel. */
const MIN_PIECE = 0.0003
const PAINTABLE = new Set<number>([G.walls, G.ceiling, G.door])

export function analyzeSharp(input: SharpInput): AnalyzeResult & { pieces: number; kept: number; pieceMap?: Int32Array } {
  const { probs, mirror, mid, mw, mh, width, height } = input
  const n = mw * mh
  const [L, A, B] = labPlanes(mid, n)
  const groups = probs.length
  const kept = input.candidates.filter((c) => c.checked || keepCandidate(c))
  const { pieces, count } = composePieces(kept, mw, mh)

  // Per-pixel best guess, used for uncovered pixels and mixed pieces.
  const pixel = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    let best = 0, bv = -1
    for (let g = 0; g < groups; g++) if (probs[g][i] > bv) { bv = probs[g][i]; best = g }
    pixel[i] = best
  }
  // Patterned surroundings (grout, wood grain), measured over a neighbourhood a little wider than a tile.
  const edges = boxMean(edgeDensity(L, mw, mh), mw, mh, Math.max(6, Math.round(Math.max(mw, mh) * 0.022)))

  const size = new Float64Array(count), edge = new Float64Array(count), mir = new Float64Array(count)
  const mean = Array.from({ length: groups }, () => new Float64Array(count))
  const votes = Array.from({ length: groups }, () => new Float64Array(count))
  const sl = new Float64Array(count), sa = new Float64Array(count), sb = new Float64Array(count)
  for (let i = 0; i < n; i++) {
    const p = pieces[i]
    if (p < 0) continue
    size[p]++; edge[p] += edges[i]; mir[p] += mirror[i]
    for (let g = 0; g < groups; g++) mean[g][p] += probs[g][i]
    votes[pixel[i]][p]++
    sl[p] += L[i]; sa[p] += A[i]; sb[p] += B[i]
  }
  const pieceLab = (p: number): Lab3 => [sl[p] / size[p], sa[p] / size[p], sb[p] / size[p]]

  // 1. Name each piece by the model's average guess over it, unless two named groups share it.
  const name = new Int16Array(count).fill(-1) // -1 = name pixel by pixel
  for (let p = 0; p < count; p++) {
    if (size[p] < n * MIN_PIECE) continue
    let best = 0, bv = -1
    for (let g = 0; g < groups; g++) if (mean[g][p] > bv) { bv = mean[g][p]; best = g }
    let mixed = false
    for (let g = 0; g < groups; g++) if (g !== best && g !== G.other && votes[g][p] >= size[p] * MIXED) mixed = true
    if (mixed) continue
    // Not paint: patterned pieces (tile, glass showing tile, wood).
    name[p] = PAINTABLE.has(best) && edge[p] / size[p] > MAX_PAINT_EDGES ? G.other : best
  }
  const labels = new Uint8Array(n)
  const sure = new Uint8Array(n).fill(G.other) // only whole, confidently named pieces
  for (let i = 0; i < n; i++) {
    const p = pieces[i]
    if (p >= 0 && name[p] >= 0) { labels[i] = sure[i] = name[p]; continue }
    const l = pixel[i]
    labels[i] = PAINTABLE.has(l) && edges[i] > MAX_PAINT_EDGES ? G.other : l
  }

  // 2. The paint colours of walls and ceiling, from their whole pieces. Paint must look like them:
  //    small off-colour pieces (a vanity front, a towel) and off-colour pixels in mixed pieces are left out.
  const paintGroups: number[] = [G.walls, G.ceiling]
  const colours = paintGroups.map((g) => paintColours(sure, L, A, B, g))
  const groupArea = paintGroups.map((g) => { let c = 0; for (let i = 0; i < n; i++) if (sure[i] === g) c++; return c })
  const nearest = (c: Lab3, tol: number): number => {
    let best = -1, bd = tol
    paintGroups.forEach((g, k) => {
      for (const ref of colours[k]) {
        const d = Math.hypot((c[0] - ref[0]) / 2, c[1] - ref[1], c[2] - ref[2])
        if (d < bd) { bd = d; best = g }
      }
    })
    return best
  }
  for (let p = 0; p < count; p++) {
    const k = paintGroups.indexOf(name[p])
    if (k < 0 || !colours[k].length) continue
    if (nearest(pieceLab(p), PAINT_TOL * 1.5) < 0 && size[p] < groupArea[k] * 0.1) name[p] = G.other
  }
  // 3. Reflections: smooth pieces well inside a mirror (not its frame), the colour of the walls.
  //    (Only walls: a reflected wall is often as pale as the ceiling, and a mirror rarely shows much ceiling.)
  const outside = new Uint8Array(n)
  for (let i = 0; i < n; i++) outside[i] = mirror[i] > 0.35 ? 0 : 1
  const fromEdge = distanceFrom(outside, mw, mh)
  const band = Math.max(3, Math.max(mw, mh) * 0.012)
  const deep = new Float64Array(count)
  for (let i = 0; i < n; i++) if (pieces[i] >= 0 && fromEdge[i] > band) deep[pieces[i]]++
  for (let p = 0; p < count; p++) {
    if (size[p] < n * MIN_PIECE || deep[p] / size[p] < 0.6 || edge[p] / size[p] > MAX_PAINT_EDGES) continue
    const c = pieceLab(p)
    if (colours[0].some((ref) => Math.hypot((c[0] - ref[0]) / 2, c[1] - ref[1], c[2] - ref[2]) < PAINT_TOL * 1.5)) name[p] = G.walls
  }
  for (let i = 0; i < n; i++) {
    const p = pieces[i]
    if (p >= 0 && name[p] >= 0) { labels[i] = name[p]; continue }
    const k = paintGroups.indexOf(labels[i])
    if (k >= 0 && colours[k].length && nearest([L[i], A[i], B[i]], PAINT_TOL * 1.5) !== labels[i]) labels[i] = G.other
  }

  // Walls rise from the floor to the ceiling: a small patch called "wall" that stays in the lower part
  // of the photo is something else (e.g. a shower floor seen through glass).
  components(mw, mh, (i) => labels[i] === G.walls, (pix, c) => {
    if (c >= n * 0.03) return
    let top = mh
    for (let k = 0; k < c; k++) top = Math.min(top, (pix[k] / mw) | 0)
    if (top > mh * 0.55) for (let k = 0; k < c; k++) labels[pix[k]] = G.other
  })
  // Specks of door, window or cabinet (bits of a mixed piece) aren't worth suggesting.
  for (const g of [G.door, G.window, G.cabinets]) {
    components(mw, mh, (i) => labels[i] === g, (pix, c) => {
      if (c < n * 0.004) for (let k = 0; k < c; k++) labels[pix[k]] = G.other
    })
  }

  // 4. Trim, then full-size masks with anti-aliased edges.
  const trimFound = detectTrim(labels, mid, mw, mh, undefined, edges)
  const out: Float32Array[] = Array.from({ length: groups }, () => new Float32Array(n))
  for (let i = 0; i < n; i++) out[labels[i]][i] = 1
  if (trimFound.found) {
    for (const p of out) for (let i = 0; i < n; i++) p[i] *= 1 - trimFound.mask[i]
    out.push(trimFound.mask)
  }
  const soft = out.map((p) => boxMean(p, mw, mh, 1))
  return { ...finishRegions(soft, mw, mh, width, height, trimFound, 3), pieces: count, kept: kept.length, pieceMap: input.keepPieces ? pieces : undefined }
}
