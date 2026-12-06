/**
 * Turns SegFormer's raw output into suggested surfaces for a photo:
 *
 * 1. Softmax over the 150 ADE20K classes, summed into a few groups
 *    (walls, ceiling, doors, floor, windows, cabinets, everything else).
 * 2. Upsample and snap to the photo's edges with a guided filter, so a wall
 *    stops at the door frame instead of in a blocky 16-pixel staircase.
 * 3. Look for trim (which ADE20K has no class for) in thin bands where walls
 *    meet the floor, doors, windows and ceiling: see `detectTrim`.
 * 4. Produce one full-resolution mask per region, with soft one-pixel edges.
 *
 * Pure (no DOM, no model), so it runs in the ML worker and in tests.
 */
import { probToMask, refineProb, resizeFloat, toGray } from '../mask/refine'
import { SRGB8_TO_LINEAR } from '../color/srgb'
import { classToGroup, G, REGION_KINDS, type RegionKind } from './regions'

const NUM_GROUPS = 7 // walls, ceiling, door, floor, window, cabinets, other

export interface AnalyzeInput {
  /** Raw logits, class-major: [numClasses][lh][lw]. */
  logits: Float32Array
  numClasses: number
  lw: number
  lh: number
  /** The photo at a medium size (long side ≈ 1024) for edge refinement and trim. */
  mid: ArrayLike<number>
  mw: number
  mh: number
  /** Full working-copy size the masks are made at. */
  width: number
  height: number
}

export interface DetectedRegion {
  kind: RegionKind
  mask: Uint8Array
  /** Share of the photo it covers, 0..1. */
  area: number
}

export type TrimResult =
  | { found: true; hex: string }
  | { found: false; reason: 'no-edges' | 'same-color' | 'too-little' }

export interface AnalyzeResult {
  regions: DetectedRegion[]
  trim: TrimResult
}

/** Smallest share of the photo worth suggesting. */
const MIN_AREA: Record<RegionKind, number> = {
  walls: 0.01, ceiling: 0.01, door: 0.006, floor: 0.01, window: 0.004, cabinets: 0.01, trim: 0.001,
}

/** Per-pixel softmax over classes, summed into groups. Returns NUM_GROUPS maps of lw × lh. */
export function groupProbabilities(logits: Float32Array, numClasses: number, n: number): Float32Array[] {
  const groupOf = classToGroup(numClasses)
  const out = Array.from({ length: NUM_GROUPS }, () => new Float32Array(n))
  for (let i = 0; i < n; i++) {
    let max = -Infinity
    for (let c = 0; c < numClasses; c++) {
      const v = logits[c * n + i]
      if (v > max) max = v
    }
    let sum = 0
    for (let c = 0; c < numClasses; c++) sum += Math.exp(logits[c * n + i] - max)
    for (let c = 0; c < numClasses; c++) out[groupOf[c]][i] += Math.exp(logits[c * n + i] - max) / sum
  }
  return out
}

export function analyze(input: AnalyzeInput): AnalyzeResult {
  const { logits, numClasses, lw, lh, mid, mw, mh, width, height } = input
  const nMid = mw * mh
  const guide = toGray(mid, mw, mh)
  const radius = Math.max(2, Math.round(Math.max(mw, mh) / 170))

  // 1–2. Group probabilities at medium size, snapped to edges.
  const low = groupProbabilities(logits, numClasses, lw * lh)
  const probs = low.map((p) => refineProb(guide, resizeFloat(p, lw, lh, mw, mh), mw, mh, radius, 2e-3))
  normalize(probs, nMid)
  const labels = argmax(probs, nMid)
  dropSmallComponents(labels, probs, mw, mh, [G.door, G.window, G.cabinets], 0.004)

  // 3. Trim.
  const trimFound = detectTrim(labels, mid, mw, mh)
  if (trimFound.found) {
    const t = refineProb(guide, trimFound.mask, mw, mh, Math.max(1, Math.round(radius / 2)), 1e-3)
    for (const p of probs) for (let i = 0; i < nMid; i++) p[i] *= 1 - t[i]
    probs.push(t) // index G.trim
  }

  // 4. Full-size masks with soft edges where two regions meet.
  const regions: DetectedRegion[] = []
  const total = width * height
  for (const kind of REGION_KINDS) {
    const g = G[kind]
    const p = probs[g]
    if (!p) continue
    const margin = new Float32Array(nMid)
    let any = false
    for (let i = 0; i < nMid; i++) {
      let other = 0
      for (let h = 0; h < probs.length; h++) if (h !== g && probs[h][i] > other) other = probs[h][i]
      const v = 0.5 + (p[i] - other) * 1.5
      margin[i] = v < 0 ? 0 : v > 1 ? 1 : v
      if (v > 0.5) any = true
    }
    if (!any) continue
    const mask = probToMask(margin, mw, mh, width, height, 4)
    let count = 0
    for (let i = 0; i < total; i++) if (mask[i] >= 128) count++
    const area = count / total
    if (area >= MIN_AREA[kind]) regions.push({ kind, mask, area })
  }
  const trim: TrimResult = trimFound.found
    ? (regions.some((r) => r.kind === 'trim') ? { found: true, hex: trimFound.hex } : { found: false, reason: 'too-little' })
    : trimFound
  return { regions, trim }
}

function normalize(probs: Float32Array[], n: number) {
  for (let i = 0; i < n; i++) {
    let s = 0
    for (const p of probs) s += p[i]
    if (s > 0) for (const p of probs) p[i] /= s
  }
}

function argmax(probs: Float32Array[], n: number): Uint8Array {
  const out = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    let best = 0, bv = -1
    for (let g = 0; g < probs.length; g++) if (probs[g][i] > bv) { bv = probs[g][i]; best = g }
    out[i] = best
  }
  return out
}

/**
 * Connected components (4-neighbour) of pixels where `inSet(i)`; calls
 * `visit(pixels)` with each component's pixel indices.
 */
export function components(w: number, h: number, inSet: (i: number) => boolean, visit: (pixels: Int32Array, count: number) => void) {
  const seen = new Uint8Array(w * h)
  const stack = new Int32Array(w * h)
  const pix = new Int32Array(w * h)
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || !inSet(s)) continue
    let sp = 0, n = 0
    stack[sp++] = s
    seen[s] = 1
    while (sp) {
      const i = stack[--sp]
      pix[n++] = i
      const x = i % w
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < w * (h - 1) ? i + w : -1]
      for (const j of nb) if (j >= 0 && !seen[j] && inSet(j)) { seen[j] = 1; stack[sp++] = j }
    }
    visit(pix, n)
  }
}

/** Small specks of the listed groups go to the next most likely group. */
function dropSmallComponents(labels: Uint8Array, probs: Float32Array[], w: number, h: number, groups: number[], minShare: number) {
  const min = w * h * minShare
  for (const g of groups) {
    components(w, h, (i) => labels[i] === g, (pix, n) => {
      if (n >= min) return
      for (let k = 0; k < n; k++) {
        const i = pix[k]
        probs[g][i] = 0
        let best = 0, bv = -1
        for (let o = 0; o < probs.length; o++) if (probs[o][i] > bv) { bv = probs[o][i]; best = o }
        labels[i] = best
      }
    })
  }
}

// ----- trim -----------------------------------------------------------------

/** CIELAB from RGBA, as three planes. */
export function labPlanes(rgba: ArrayLike<number>, n: number): [Float32Array, Float32Array, Float32Array] {
  const L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n)
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116)
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = SRGB8_TO_LINEAR[rgba[j]], g = SRGB8_TO_LINEAR[rgba[j + 1]], b = SRGB8_TO_LINEAR[rgba[j + 2]]
    const fx = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047)
    const fy = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b)
    const fz = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883)
    L[i] = 116 * fy - 16
    A[i] = 500 * (fx - fy)
    B[i] = 200 * (fy - fz)
  }
  return [L, A, B]
}

/** Approximate Euclidean distance (chamfer 3-4) from the seed pixels, in pixels. */
export function distanceFrom(seeds: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e9
  const d = new Float32Array(w * h)
  for (let i = 0; i < d.length; i++) d[i] = seeds[i] ? 0 : INF
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    let v = d[i]
    if (x > 0) v = Math.min(v, d[i - 1] + 3)
    if (y > 0) {
      v = Math.min(v, d[i - w] + 3)
      if (x > 0) v = Math.min(v, d[i - w - 1] + 4)
      if (x < w - 1) v = Math.min(v, d[i - w + 1] + 4)
    }
    d[i] = v
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x
    let v = d[i]
    if (x < w - 1) v = Math.min(v, d[i + 1] + 3)
    if (y < h - 1) {
      v = Math.min(v, d[i + w] + 3)
      if (x < w - 1) v = Math.min(v, d[i + w + 1] + 4)
      if (x > 0) v = Math.min(v, d[i + w - 1] + 4)
    }
    d[i] = v
  }
  for (let i = 0; i < d.length; i++) d[i] /= 3
  return d
}

/** Pixels of `a` touching `b` and of `b` touching `a` (4-neighbour). */
function boundary(labels: Uint8Array, w: number, h: number, a: number, b: number): Uint8Array {
  const out = new Uint8Array(w * h)
  let any = false
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, l = labels[i]
    if (l !== a && l !== b) continue
    const other = l === a ? b : a
    if ((x > 0 && labels[i - 1] === other) || (x < w - 1 && labels[i + 1] === other) ||
      (y > 0 && labels[i - w] === other) || (y < h - 1 && labels[i + w] === other)) {
      out[i] = 1
      any = true
    }
  }
  return any ? out : new Uint8Array(0)
}

type Lab3 = [number, number, number]
const dE = (L: Float32Array, A: Float32Array, B: Float32Array, i: number, c: Lab3) =>
  Math.hypot(L[i] - c[0], A[i] - c[1], B[i] - c[2])

/** Per-channel median Lab of pixels where `pick(i)`, sampling at most ~40k pixels. */
function medianLab(L: Float32Array, A: Float32Array, B: Float32Array, n: number, pick: (i: number) => boolean): Lab3 | null {
  let count = 0
  for (let i = 0; i < n; i++) if (pick(i)) count++
  if (count < 50) return null
  const step = Math.max(1, Math.floor(count / 40000))
  const ls: number[] = [], as: number[] = [], bs: number[] = []
  let k = 0
  for (let i = 0; i < n; i++) {
    if (!pick(i)) continue
    if (k++ % step) continue
    ls.push(L[i]); as.push(A[i]); bs.push(B[i])
  }
  const med = (v: number[]) => v.sort((x, y) => x - y)[v.length >> 1]
  return [med(ls), med(as), med(bs)]
}

/** k-means in Lab; returns cluster centres sorted by size (largest first). */
function kmeans(pts: Lab3[], k: number, iters = 10): { c: Lab3; n: number }[] {
  if (!pts.length) return []
  const sorted = [...pts].sort((p, q) => p[0] - q[0])
  let centres: Lab3[] = Array.from({ length: k }, (_, j) => [...sorted[Math.floor(((j + 0.5) / k) * sorted.length)]] as Lab3)
  let counts = new Array(k).fill(0)
  for (let it = 0; it < iters; it++) {
    const sums = Array.from({ length: k }, () => [0, 0, 0])
    counts = new Array(k).fill(0)
    for (const p of pts) {
      let best = 0, bd = Infinity
      for (let j = 0; j < k; j++) {
        const d = (p[0] - centres[j][0]) ** 2 + (p[1] - centres[j][1]) ** 2 + (p[2] - centres[j][2]) ** 2
        if (d < bd) { bd = d; best = j }
      }
      sums[best][0] += p[0]; sums[best][1] += p[1]; sums[best][2] += p[2]
      counts[best]++
    }
    centres = centres.map((c, j) => (counts[j] ? [sums[j][0] / counts[j], sums[j][1] / counts[j], sums[j][2] / counts[j]] : c) as Lab3)
  }
  return centres.map((c, j) => ({ c, n: counts[j] })).sort((a, b) => b.n - a.n)
}

function labToHex([L, a, b]: Lab3): string {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200
  const inv = (t: number) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27))
  const x = 0.95047 * inv(fx), y = inv(fy), z = 1.08883 * inv(fz)
  const lin = [3.2404542 * x - 1.5371385 * y - 0.4985314 * z, -0.969266 * x + 1.8760108 * y + 0.041556 * z, 0.0556434 * x - 0.2040259 * y + 1.0572252 * z]
  return '#' + lin.map((c) => {
    const v = Math.min(1, Math.max(0, c))
    const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055
    return Math.round(s * 255).toString(16).padStart(2, '0')
  }).join('')
}

/** How far trim may reach from each kind of edge, as a share of the photo's height or long side. */
const BANDS = [
  { pair: G.floor, share: 0.045, of: 'h' as const, minDiff: 11 }, // baseboards
  { pair: G.door, share: 0.028, of: 'long' as const, minDiff: 11 }, // door casings
  { pair: G.window, share: 0.028, of: 'long' as const, minDiff: 11 }, // window casings and sills
  { pair: G.ceiling, share: 0.022, of: 'h' as const, minDiff: 14 }, // crown moulding (stricter: ceilings shade a lot)
]

/**
 * Trim isn't one of ADE20K's classes, so it's found from where it usually is
 * and how it looks:
 * - **Where:** thin bands along the edges between walls and the floor
 *   (baseboards), doors and windows (casings) and the ceiling (crown).
 * - **How it looks:** a different colour from both the wall and the thing on
 *   the other side of the edge, and the same colour as the other trim.
 *
 * So: collect band pixels that differ from both neighbours, find the most
 * common colour among them (k-means), and keep band pixels close to it.
 * Trim painted the same colour as the walls can't be told apart this way.
 */
export function detectTrim(labels: Uint8Array, rgba: ArrayLike<number>, w: number, h: number):
  ({ found: true; mask: Float32Array; hex: string }) | ({ found: false; reason: 'no-edges' | 'same-color' | 'too-little' }) {
  const n = w * h
  const long = Math.max(w, h)
  const [L, A, B] = labPlanes(rgba, n)
  const zones = BANDS.map((b) => {
    const seeds = boundary(labels, w, h, G.walls, b.pair)
    if (!seeds.length) return null
    return { ...b, dist: distanceFrom(seeds, w, h), width: b.share * (b.of === 'h' ? h : long) }
  }).filter((z): z is NonNullable<typeof z> => !!z)
  if (!zones.length) return { found: false, reason: 'no-edges' }

  const inAnyZone = (i: number) => zones.some((z) => z.dist[i] <= z.width * 1.5)
  const wallRef = medianLab(L, A, B, n, (i) => labels[i] === G.walls && !inAnyZone(i))
    ?? medianLab(L, A, B, n, (i) => labels[i] === G.walls)
  if (!wallRef) return { found: false, reason: 'no-edges' }
  const refs = zones.map((z) => medianLab(L, A, B, n, (i) => labels[i] === z.pair && z.dist[i] > z.width * 1.5)
    ?? medianLab(L, A, B, n, (i) => labels[i] === z.pair))

  // Candidates: in a band, on the wall or its neighbour, and unlike both.
  const cand = new Uint8Array(n)
  let candCount = 0
  for (let i = 0; i < n; i++) {
    const l = labels[i]
    for (let zi = 0; zi < zones.length; zi++) {
      const z = zones[zi]
      if (z.dist[i] > z.width || (l !== G.walls && l !== z.pair)) continue
      if (dE(L, A, B, i, wallRef) < z.minDiff) continue
      const ref = refs[zi]
      if (ref && dE(L, A, B, i, ref) < z.minDiff) continue
      cand[i] = 1
      candCount++
      break
    }
  }
  if (candCount < n * 0.0015) return { found: false, reason: 'same-color' }

  // The most common candidate colour is taken to be the trim's.
  const pts: Lab3[] = []
  const step = Math.max(1, Math.floor(candCount / 15000))
  for (let i = 0, k = 0; i < n; i++) if (cand[i] && k++ % step === 0) pts.push([L[i], A[i], B[i]])
  const trimLab = kmeans(pts, 3)[0].c
  const trimVsWall = Math.hypot(trimLab[0] - wallRef[0], trimLab[1] - wallRef[1], trimLab[2] - wallRef[2])
  if (trimVsWall < 9) return { found: false, reason: 'same-color' }

  const mask = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    if (!cand[i]) continue
    const d = dE(L, A, B, i, trimLab)
    if (d < 16 && d < dE(L, A, B, i, wallRef)) mask[i] = 1
  }
  // Remove specks: trim comes in runs (a baseboard, a casing leg).
  const minPiece = Math.max(12, n * 0.0003)
  let kept = 0
  components(w, h, (i) => mask[i] > 0, (pix, cnt) => {
    if (cnt < minPiece) for (let k = 0; k < cnt; k++) mask[pix[k]] = 0
    else kept += cnt
  })
  if (kept < n * 0.0015) return { found: false, reason: 'too-little' }
  return { found: true, mask, hex: labToHex(trimLab) }
}
