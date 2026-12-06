/**
 * Turns SegFormer's raw output into suggested surfaces for a photo:
 *
 * 1. Softmax over the 150 ADE20K classes, summed into a few groups
 *    (walls, ceiling, doors, floor, windows, cabinets, everything else).
 * 2. Upsample and snap to the photo's edges with a guided filter, so a wall
 *    stops at the door frame instead of in a blocky 16-pixel staircase.
 *    Then keep only smooth, paint-coloured parts of walls and ceiling, and
 *    grow them back out pixel by pixel to the photo's real edges (`regrow`),
 *    and add the wall and ceiling seen in mirrors (`addReflections`).
 * 3. Look for trim (which ADE20K has no class for) in thin bands where walls
 *    meet the floor, doors, windows and ceiling: see `detectTrim`.
 * 4. Produce one full-resolution mask per region, with soft one-pixel edges.
 *
 * Pure (no DOM, no model), so it runs in the ML worker and in tests.
 */
import { boxMean, domainTransform, probToMask, resizeFloat } from '../mask/refine'
import { slic, superpixelMeans, type Superpixels } from '../mask/superpixels'
import { SRGB8_TO_LINEAR } from '../color/srgb'
import { classToGroup, G, REGION_KINDS, type RegionKind } from './regions'

export const NUM_GROUPS = 7 // walls, ceiling, door, floor, window, cabinets, other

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

/** Below this average confidence, a patch isn't suggested at all (better a gap you fill with Select than paint on the wrong thing). */
export const MIN_CONFIDENCE = 0.5

export function analyze(input: AnalyzeInput): AnalyzeResult {
  const { logits, numClasses, lw, lh, mid, mw, mh, width, height } = input
  const nMid = mw * mh
  const [L, A, B] = labPlanes(mid, nMid)

  // 1. Group probabilities, upsampled to medium size (still blurry: the model sees 1/4 resolution).
  const low = groupProbabilities(logits, numClasses, lw * lh)
  const up = low.map((p) => resizeFloat(p, lw, lh, mw, mh))
  const mirror = resizeFloat(classProbability(logits, numClasses, lw * lh, MIRROR_CLASS), lw, lh, mw, mh)

  // 2. Snap to the photo: spread each guess within its region but not across
  //    edges in the photo, so borders land on real edges.
  const probs: Float32Array[] = up
  domainTransform([L, A, B], [...probs, mirror], mw, mh, Math.max(mw, mh) / 25, 8)
  for (let i = 0; i < nMid; i++) {
    let best = 0
    for (const p of probs) if (p[i] > best) best = p[i]
    if (best < MIN_CONFIDENCE) { for (const p of probs) p[i] = 0; probs[G.other][i] = 1 }
  }
  const sp = slic(L, A, B, mw, mh, Math.max(6, Math.round(Math.sqrt(nMid / 6000))), 10, 6)
  const labels = argmax(probs, nMid)
  dropSmallComponents(labels, probs, mw, mh, [G.door, G.window, G.cabinets], 0.004)
  // Where walls meet the ceiling and floor, the edge is a (nearly) straight line: smooth out wobbles.
  straightenBoundary(labels, probs, mw, mh, G.ceiling, G.walls)
  straightenBoundary(labels, probs, mw, mh, G.walls, G.floor)
  squareUp(labels, probs, mw, mh, G.door)
  squareUp(labels, probs, mw, mh, G.window)
  // Keep only what looks like paint: tile, glass, wood and the like are left out.
  // Measured over a neighbourhood a few superpixels wide, so a tile's smooth face still counts as patterned.
  const spStep = Math.max(6, Math.round(Math.sqrt(nMid / 6000)))
  const edges = boxMean(edgeDensity(L, mw, mh), mw, mh, spStep * 2)
  for (const g of [G.walls, G.ceiling, G.door]) keepPaintable(labels, probs, sp, L, A, B, edges, g)
  dropSmallComponents(labels, probs, mw, mh, [G.walls, G.ceiling], 0.002, true)
  // keepPaintable works patch by patch, which leaves a staircase along tile and gaps where the
  // model was unsure: grow walls and ceiling back out, pixel by pixel, over anything that is
  // smooth and their colour, so they stop exactly at the photo's (straight) edges.
  const fine = boxMean(edgeDensity(L, mw, mh), mw, mh, 2)
  const colours = [G.walls, G.ceiling].map((g) => paintColours(labels, L, A, B, g))
  regrow(labels, probs, L, A, B, mw, mh, fine, [G.walls, G.ceiling], colours, Math.round(Math.max(mw, mh) * 0.15))
  // Mirrors show the room behind you: paint the wall (and ceiling) you see in them too.
  addReflections(labels, probs, mirror, L, A, B, mw, mh, fine, [G.walls, G.ceiling], colours)
  majority(labels, probs, mw, mh, 2)

  // 3. Trim.
  const trimFound = detectTrim(labels, mid, mw, mh, sp, edges)
  if (trimFound.found) {
    for (const p of probs) for (let i = 0; i < nMid; i++) p[i] *= 1 - trimFound.mask[i]
    probs.push(trimFound.mask) // index G.trim
  }

  // 4. Full-size masks with soft edges where two regions meet.
  return finishRegions(probs, mw, mh, width, height, trimFound)
}

/** Full-size masks (soft one-pixel edges where two regions meet) from medium-size group probabilities, trim included. */
export function finishRegions(probs: Float32Array[], mw: number, mh: number, width: number, height: number, trimFound: ReturnType<typeof detectTrim>, steep = 4): AnalyzeResult {
  const nMid = mw * mh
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
    const mask = probToMask(margin, mw, mh, width, height, steep)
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

/** ADE20K's "mirror". */
export const MIRROR_CLASS = 27

/** Softmax probability of one class. Returns an lw × lh map. */
export function classProbability(logits: Float32Array, numClasses: number, n: number, cls: number): Float32Array {
  const out = new Float32Array(n)
  if (cls >= numClasses) return out
  for (let i = 0; i < n; i++) {
    let max = -Infinity
    for (let c = 0; c < numClasses; c++) if (logits[c * n + i] > max) max = logits[c * n + i]
    let sum = 0
    for (let c = 0; c < numClasses; c++) sum += Math.exp(logits[c * n + i] - max)
    out[i] = Math.exp(logits[cls * n + i] - max) / sum
  }
  return out
}

const setLabel = (labels: Uint8Array, probs: Float32Array[], i: number, g: number) => {
  labels[i] = g
  for (let q = 0; q < probs.length; q++) probs[q][i] = q === g ? 1 : 0
}

/** Colour distance with lightness counted half (shading and reflections change lightness more than hue). */
export const paintDist = (L: Float32Array, A: Float32Array, B: Float32Array, i: number, c: Lab3) =>
  Math.hypot((L[i] - c[0]) / 2, A[i] - c[1], B[i] - c[2])

/** The main colours of a region (k-means; clusters with at least 10% of it). */
export function paintColours(labels: Uint8Array, L: Float32Array, A: Float32Array, B: Float32Array, g: number): Lab3[] {
  let count = 0
  for (let i = 0; i < labels.length; i++) if (labels[i] === g) count++
  if (count < 50) return []
  const step = Math.max(1, Math.floor(count / 20000))
  const pts: Lab3[] = []
  for (let i = 0, k = 0; i < labels.length; i++) if (labels[i] === g && k++ % step === 0) pts.push([L[i], A[i], B[i]])
  const cl = kmeans(pts, Math.min(3, pts.length))
  return cl.filter((c) => c.n >= pts.length * 0.1).map((c) => c.c)
}

/** Below this share of edge pixels in a 5 × 5 window a pixel counts as smooth (painted), not a grout line or wood grain. */
const SMOOTH = 0.15
/** How close (lightness counted half) a pixel must be to one of a region's paint colours to join it. */
export const PAINT_TOL = 9

/**
 * Grows the listed regions into neighbouring unclaimed pixels that are smooth,
 * close to one of the region's colours, and close to the neighbour they're
 * reached from (so growth stops at real edges, which keeps straight edges
 * straight). Regions grow at the same time, so where two meet they split the
 * gap fairly. Growth reaches at most `maxDist` pixels.
 */
export function regrow(labels: Uint8Array, probs: Float32Array[], L: Float32Array, A: Float32Array, B: Float32Array, w: number, h: number,
  fine: Float32Array, groups: number[], colours: Lab3[][], maxDist: number) {
  const n = w * h
  const dist = new Uint16Array(n)
  const queue = new Int32Array(n)
  let head = 0, tail = 0
  const gi = new Int8Array(8).fill(-1)
  groups.forEach((g, k) => { if (colours[k].length) gi[g] = k })
  for (let i = 0; i < n; i++) if (gi[labels[i]] >= 0) queue[tail++] = i
  // Close to one of region k's colours, and closer to it than to any other region's (white walls under a white ceiling).
  const near = (i: number, k: number) => {
    let best = -1, bd = PAINT_TOL
    colours.forEach((cs, q) => { for (const c of cs) { const d = paintDist(L, A, B, i, c); if (d < bd) { bd = d; best = q } } })
    return best === k
  }
  const step = (i: number, j: number) => Math.abs(L[i] - L[j]) + Math.abs(A[i] - A[j]) + Math.abs(B[i] - B[j]) < 5
  while (head < tail) {
    const i = queue[head++]
    const k = gi[labels[i]]
    if (k < 0 || dist[i] >= maxDist) continue
    const x = i % w
    const nb0 = x > 0 ? i - 1 : -1, nb1 = x < w - 1 ? i + 1 : -1, nb2 = i >= w ? i - w : -1, nb3 = i < n - w ? i + w : -1
    for (const j of [nb0, nb1, nb2, nb3]) {
      if (j < 0 || labels[j] !== G.other) continue
      // Smooth and the region's colour; the last pixel or two before an edge only need the colour.
      const smooth = fine[j] < SMOOTH || dist[i] < 2
      if (!smooth || !step(i, j) || !near(j, k)) continue
      setLabel(labels, probs, j, groups[k])
      dist[j] = dist[i] + 1
      queue[tail++] = j
    }
  }
}

/**
 * Inside mirrors (ADE20K's class 27), pixels that are smooth and the colour of
 * the walls or ceiling are their reflection, and are added to that region. A
 * band along the mirror's edge is skipped: that's usually its frame.
 */
export function addReflections(labels: Uint8Array, probs: Float32Array[], mirror: Float32Array, L: Float32Array, A: Float32Array, B: Float32Array,
  w: number, h: number, fine: Float32Array, groups: number[], colours: Lab3[][]) {
  const n = w * h
  const inMirror = new Uint8Array(n)
  components(w, h, (i) => mirror[i] > 0.35 && (labels[i] === G.other || groups.includes(labels[i])), (pix, cnt) => {
    if (cnt >= n * 0.003) for (let k = 0; k < cnt; k++) inMirror[pix[k]] = 1
  })
  const outside = new Uint8Array(n)
  for (let i = 0; i < n; i++) outside[i] = inMirror[i] ? 0 : 1
  const fromEdge = distanceFrom(outside, w, h)
  const band = Math.max(3, Math.max(w, h) * 0.012)
  const found = new Int8Array(n).fill(-1)
  for (let i = 0; i < n; i++) {
    if (!inMirror[i] || fromEdge[i] <= band || fine[i] >= SMOOTH) continue
    let best = -1, bd = PAINT_TOL * 1.3 // reflections are a little less true to colour
    groups.forEach((g, k) => { for (const c of colours[k]) { const d = paintDist(L, A, B, i, c); if (d < bd) { bd = d; best = g } } })
    found[i] = best
  }
  // Keep runs of reflection, not specks of a matching colour in a busy reflection.
  for (const g of groups) {
    components(w, h, (i) => found[i] === g, (pix, cnt) => {
      if (cnt < n * 0.0008) return
      for (let k = 0; k < cnt; k++) setLabel(labels, probs, pix[k], g)
    })
  }
}

/** Each pixel takes the most common label within `r` pixels when that label has a clear majority: removes ragged single-pixel edges. */
export function majority(labels: Uint8Array, probs: Float32Array[], w: number, h: number, r: number) {
  const n = w * h
  const groups = new Set<number>()
  for (let i = 0; i < n; i++) groups.add(labels[i])
  const best = new Float32Array(n), bestG = new Uint8Array(labels)
  const ind = new Float32Array(n)
  for (const g of groups) {
    for (let i = 0; i < n; i++) ind[i] = labels[i] === g ? 1 : 0
    const m = boxMean(ind, w, h, r)
    for (let i = 0; i < n; i++) if (m[i] > best[i]) { best[i] = m[i]; bestG[i] = g }
  }
  for (let i = 0; i < n; i++) if (bestG[i] !== labels[i] && best[i] > 0.6) setLabel(labels, probs, i, bestG[i])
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
function dropSmallComponents(labels: Uint8Array, probs: Float32Array[], w: number, h: number, groups: number[], minShare: number, toOther = false) {
  const min = w * h * minShare
  for (const g of groups) {
    components(w, h, (i) => labels[i] === g, (pix, n) => {
      if (n >= min) return
      for (let k = 0; k < n; k++) {
        const i = pix[k]
        if (toOther) { for (let q = 0; q < probs.length; q++) probs[q][i] = q === G.other ? 1 : 0; labels[i] = G.other; continue }
        probs[g][i] = 0
        let best = 0, bv = -1
        for (let o = 0; o < probs.length; o++) if (probs[o][i] > bv) { bv = probs[o][i]; best = o }
        labels[i] = best
      }
    })
  }
}

/**
 * The boundary between `upper` (e.g. ceiling) and `lower` (e.g. walls) is
 * found per column, then smoothed with a running median (which keeps straight
 * lines straight and removes wobbles) and pixels between the two are moved
 * to the right side.
 */
export function straightenBoundary(labels: Uint8Array, probs: Float32Array[], w: number, h: number, upper: number, lower: number) {
  // Per column: last `upper` pixel and first `lower` pixel below it, with only unsure pixels between.
  const ys = new Float32Array(w).fill(NaN)
  const tops = new Int32Array(w).fill(-1)
  const maxGap = Math.max(2, h * 0.05)
  for (let x = 0; x < w; x++) {
    let lastUpper = -1
    for (let y = 0; y < h; y++) {
      const l = labels[y * w + x]
      if (l === upper) lastUpper = y
      else if (l === lower && lastUpper >= 0) {
        if (y - lastUpper - 1 <= maxGap) { ys[x] = (lastUpper + 1 + y) / 2; tops[x] = lastUpper + 1 }
        break
      } else if (l !== G.other) lastUpper = -1
    }
  }
  const win = Math.max(3, Math.round(w / 14))
  const maxMove = Math.max(2, h * 0.04)
  const smooth = new Float32Array(w).fill(NaN)
  const buf: number[] = []
  for (let x = 0; x < w; x++) {
    if (Number.isNaN(ys[x])) continue
    buf.length = 0
    for (let k = Math.max(0, x - win); k <= Math.min(w - 1, x + win); k++) if (!Number.isNaN(ys[k])) buf.push(ys[k])
    if (buf.length < win / 2) continue // too few neighbours (e.g. the edge is mostly hidden): leave as is
    buf.sort((a, b) => a - b)
    smooth[x] = buf[buf.length >> 1]
  }
  const set = (i: number, g: number) => {
    labels[i] = g
    for (let k = 0; k < probs.length; k++) probs[k][i] = k === g ? 1 : 0
  }
  for (let x = 0; x < w; x++) {
    const y0 = ys[x], ys1 = smooth[x]
    if (Number.isNaN(y0) || Number.isNaN(ys1) || Math.abs(ys1 - y0) > maxMove) continue
    const line = Math.round(ys1)
    // Re-label the span around the edge: above the smoothed line is `upper`, below is `lower`.
    const from = Math.max(0, Math.min(tops[x], line) - 1), to = Math.min(h, Math.max(Math.ceil(y0) + Math.ceil(y0 - tops[x]) + 1, line + 1))
    for (let y = from; y < to; y++) {
      const i = y * w + x, l = labels[i]
      if (l !== upper && l !== lower && l !== G.other) continue
      set(i, y < line ? upper : lower)
    }
  }
}

/**
 * Doors and windows are rectangles, seen in perspective. Fit four straight
 * edges to each detected door or window (robust line fits to its outline) and
 * replace its wobbly outline with that four-sided shape.
 */
export function squareUp(labels: Uint8Array, probs: Float32Array[], w: number, h: number, g: number, minShare = 0.004) {
  const set = (i: number, k: number) => {
    labels[i] = k
    for (let q = 0; q < probs.length; q++) probs[q][i] = q === k ? 1 : 0
  }
  components(w, h, (i) => labels[i] === g, (pix, n) => {
    if (n < w * h * minShare) return
    let x0 = w, x1 = 0, y0 = h, y1 = 0
    for (let k = 0; k < n; k++) {
      const x = pix[k] % w, y = (pix[k] / w) | 0
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
    }
    const inComp = new Uint8Array((x1 - x0 + 1) * (y1 - y0 + 1))
    const bw = x1 - x0 + 1
    for (let k = 0; k < n; k++) inComp[((pix[k] / w | 0) - y0) * bw + (pix[k] % w) - x0] = 1
    // Extents per row and per column.
    const left: [number, number][] = [], right: [number, number][] = [], top: [number, number][] = [], bottom: [number, number][] = []
    for (let y = y0; y <= y1; y++) {
      let a = -1, b = -1
      for (let x = x0; x <= x1; x++) if (inComp[(y - y0) * bw + x - x0]) { if (a < 0) a = x; b = x }
      if (a >= 0) { left.push([y, a]); right.push([y, b + 1]) }
    }
    for (let x = x0; x <= x1; x++) {
      let a = -1, b = -1
      for (let y = y0; y <= y1; y++) if (inComp[(y - y0) * bw + x - x0]) { if (a < 0) a = y; b = y }
      if (a >= 0) { top.push([x, a]); bottom.push([x, b + 1]) }
    }
    const L = robustLine(left), R = robustLine(right), T = robustLine(top), B = robustLine(bottom)
    if (!L || !R || !T || !B) return
    const pad = Math.max(2, Math.round(Math.max(x1 - x0, y1 - y0) * 0.06))
    for (let y = Math.max(0, y0 - pad); y <= Math.min(h - 1, y1 + pad); y++) {
      for (let x = Math.max(0, x0 - pad); x <= Math.min(w - 1, x1 + pad); x++) {
        const i = y * w + x
        const inside = x >= L(y) && x < R(y) && y >= T(x) && y < B(x)
        const l = labels[i]
        if (inside && (l === G.other || l === G.walls)) set(i, g)
        else if (!inside && l === g) set(i, G.other)
      }
    }
  })
}

/** Least-squares line v = a + b·u, refit after dropping the worst 30% of points. */
function robustLine(pts: [number, number][]): ((u: number) => number) | null {
  if (pts.length < 4) return null
  const fit = (p: [number, number][]) => {
    let su = 0, sv = 0, suu = 0, suv = 0
    for (const [u, v] of p) { su += u; sv += v; suu += u * u; suv += u * v }
    const m = p.length, d = m * suu - su * su
    const b = d ? (m * suv - su * sv) / d : 0
    return { a: (sv - b * su) / m, b }
  }
  let f = fit(pts)
  for (let it = 0; it < 2; it++) {
    const res = pts.map((p) => Math.abs(p[1] - (f.a + f.b * p[0])))
    const cut = [...res].sort((x, y) => x - y)[Math.floor(res.length * 0.7)]
    const keep = pts.filter((_, k) => res[k] <= cut)
    if (keep.length < 4) break
    f = fit(keep)
  }
  return (u: number) => f.a + f.b * u
}

/** 1 where the lightness changes sharply (grout lines, wood grain, edges), else 0. */
export function edgeDensity(L: Float32Array, w: number, h: number, threshold = 8): Float32Array {
  const out = new Float32Array(w * h)
  for (let y = 1; y < h; y++) for (let x = 1; x < w; x++) {
    const i = y * w + x
    if (Math.abs(L[i] - L[i - 1]) + Math.abs(L[i] - L[i - w]) > threshold) out[i] = 1
  }
  return out
}

/** A share of edge pixels above this means a patterned surface (tile, glass showing tile, wood), not paint. */
export const MAX_PAINT_EDGES = 0.06

/**
 * The model calls tiled shower walls "wall", and sometimes the vanity and
 * mirror too. Painted surfaces are smooth and one colour, so: group the
 * region's superpixels by colour, keep smooth colour groups (the main paint
 * colour, plus other big smooth ones such as an accent wall), and drop
 * patterned or small off-colour ones. Dropped areas aren't suggested at all.
 */
export function keepPaintable(labels: Uint8Array, probs: Float32Array[], sp: Superpixels, L: Float32Array, A: Float32Array, B: Float32Array, edges: Float32Array, g: number) {
  const n = labels.length, k = sp.count
  const size = new Float64Array(k), inG = new Float64Array(k)
  const sl = new Float64Array(k), sa = new Float64Array(k), sb = new Float64Array(k), se = new Float64Array(k)
  for (let i = 0; i < n; i++) {
    const c = sp.labels[i]
    size[c]++; sl[c] += L[i]; sa[c] += A[i]; sb[c] += B[i]; se[c] += edges[i]
    if (labels[i] === g) inG[c]++
  }
  const members: number[] = []
  for (let c = 0; c < k; c++) if (inG[c] > size[c] / 2) members.push(c)
  if (!members.length) return
  const feat = (c: number): Lab3 => [sl[c] / size[c] / 2, sa[c] / size[c], sb[c] / size[c]] // lightness counts half: shading varies
  const edgeOf = (c: number) => se[c] / size[c]
  // Weighted k-means on colour.
  const pts = members.map(feat)
  const wts = members.map((c) => size[c])
  const K = Math.min(4, members.length)
  const order = members.map((_, j) => j).sort((x, y) => pts[x][0] - pts[y][0])
  let centres: Lab3[] = Array.from({ length: K }, (_, j) => [...pts[order[Math.floor(((j + 0.5) / K) * order.length)]]] as Lab3)
  const assign = new Int32Array(members.length)
  for (let it = 0; it < 12; it++) {
    const sums = Array.from({ length: K }, () => [0, 0, 0, 0])
    pts.forEach((p, j) => {
      let best = 0, bd = Infinity
      centres.forEach((q, m) => { const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2; if (d < bd) { bd = d; best = m } })
      assign[j] = best
      const s4 = sums[best]
      s4[0] += p[0] * wts[j]; s4[1] += p[1] * wts[j]; s4[2] += p[2] * wts[j]; s4[3] += wts[j]
    })
    centres = centres.map((q, m) => (sums[m][3] ? [sums[m][0] / sums[m][3], sums[m][1] / sums[m][3], sums[m][2] / sums[m][3]] : q) as Lab3)
  }
  const total = wts.reduce((a, b) => a + b, 0)
  const share = new Float64Array(K), edge = new Float64Array(K)
  members.forEach((c, j) => { share[assign[j]] += size[c]; edge[assign[j]] += se[c] })
  for (let m = 0; m < K; m++) { edge[m] = share[m] ? edge[m] / share[m] : 1; share[m] /= total }
  const smooth = (m: number) => edge[m] < MAX_PAINT_EDGES
  let ref = -1
  for (let m = 0; m < K; m++) if (smooth(m) && (ref < 0 || share[m] > share[ref])) ref = m
  const keep = new Uint8Array(K)
  if (ref >= 0) {
    for (let m = 0; m < K; m++) {
      if (!smooth(m)) continue
      const d = Math.hypot(centres[m][0] - centres[ref][0], centres[m][1] - centres[ref][1], centres[m][2] - centres[ref][2])
      if (d < 10 || (d < 25 && share[m] >= 0.12) || share[m] >= 0.25) keep[m] = 1
    }
  }
  const drop = new Uint8Array(k)
  members.forEach((c, j) => { if (!keep[assign[j]] || edgeOf(c) > MAX_PAINT_EDGES * 2) drop[c] = 1 })
  for (let i = 0; i < n; i++) {
    if (labels[i] !== g || !drop[sp.labels[i]]) continue
    labels[i] = G.other
    for (let q = 0; q < probs.length; q++) probs[q][i] = q === G.other ? 1 : 0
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

/**
 * Pixels of `a` within `gap` pixels of `b`, and of `b` within `gap` of `a`
 * (unsure pixels can sit between the two). Empty array if they never meet.
 */
function boundary(labels: Uint8Array, w: number, h: number, a: number, b: number, gap: number): { seeds: Uint8Array; dA: Float32Array; dB: Float32Array } | null {
  const n = w * h
  const isA = new Uint8Array(n), isB = new Uint8Array(n)
  let anyA = false, anyB = false
  for (let i = 0; i < n; i++) {
    if (labels[i] === a) { isA[i] = 1; anyA = true } else if (labels[i] === b) { isB[i] = 1; anyB = true }
  }
  if (!anyA || !anyB) return null
  const dA = distanceFrom(isA, w, h), dB = distanceFrom(isB, w, h)
  const seeds = new Uint8Array(n)
  let any = false
  for (let i = 0; i < n; i++) {
    if ((isA[i] && dB[i] <= gap) || (isB[i] && dA[i] <= gap)) { seeds[i] = 1; any = true }
  }
  return any ? { seeds, dA, dB } : null
}

export type Lab3 = [number, number, number]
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
export function detectTrim(labels: Uint8Array, rgba: ArrayLike<number>, w: number, h: number, sp?: Superpixels, edges?: Float32Array):
  ({ found: true; mask: Float32Array; hex: string }) | ({ found: false; reason: 'no-edges' | 'same-color' | 'too-little' }) {
  const n = w * h
  const long = Math.max(w, h)
  const [L, A, B] = labPlanes(rgba, n)
  const zones = BANDS.map((b) => {
    const width = b.share * (b.of === 'h' ? h : long)
    const bd = boundary(labels, w, h, G.walls, b.pair, width)
    if (!bd) return null
    return { ...b, dist: distanceFrom(bd.seeds, w, h), dWall: bd.dA, dPair: bd.dB, width }
  }).filter((z): z is NonNullable<typeof z> => !!z)
  if (!zones.length) return { found: false, reason: 'no-edges' }

  const inAnyZone = (i: number) => zones.some((z) => z.dist[i] <= z.width * 1.5)
  const wallRef = medianLab(L, A, B, n, (i) => labels[i] === G.walls && !inAnyZone(i))
    ?? medianLab(L, A, B, n, (i) => labels[i] === G.walls)
  if (!wallRef) return { found: false, reason: 'no-edges' }
  const refs = zones.map((z) => medianLab(L, A, B, n, (i) => labels[i] === z.pair && z.dist[i] > z.width * 1.5)
    ?? medianLab(L, A, B, n, (i) => labels[i] === z.pair))

  // Baseboards run along the bottom of a wall: for the floor band, unsure pixels only count with
  // wall straight above and floor straight below (not, say, the foot of a cabinet beside the wall).
  const floorBand = zones.find((z) => z.pair === G.floor)
  const wallAbove = new Float32Array(n).fill(Infinity), floorBelow = new Float32Array(n).fill(Infinity)
  if (floorBand) {
    for (let x = 0; x < w; x++) {
      let last = -Infinity
      for (let y = 0; y < h; y++) { const i = y * w + x; if (labels[i] === G.walls) last = y; wallAbove[i] = y - last }
      last = Infinity
      for (let y = h - 1; y >= 0; y--) { const i = y * w + x; if (labels[i] === G.floor) last = y; floorBelow[i] = last - y }
    }
  }
  // Candidates: in a band, on the wall or its neighbour, and unlike both.
  const cand = new Uint8Array(n)
  let candCount = 0
  for (let i = 0; i < n; i++) {
    const l = labels[i]
    for (let zi = 0; zi < zones.length; zi++) {
      const z = zones[zi]
      if (z.dist[i] > z.width || (l !== G.walls && l !== z.pair && l !== G.other)) continue
      // Unsure pixels only count when they sit between the wall and its neighbour.
      if (l === G.other && (z.dWall[i] > z.width || z.dPair[i] > z.width)) continue
      if (l === G.other && z.pair === G.floor && (wallAbove[i] > z.width || floorBelow[i] > z.width)) continue
      if (edges && edges[i] > MAX_PAINT_EDGES * 2.5) continue // trim is painted: not tile or wood grain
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
  // Remove specks and blobs: trim comes in thin runs (a baseboard, a casing leg), never patches.
  const minPiece = Math.max(12, n * 0.0003)
  // Blobs: anything more than `maxThick` across (measured as twice the distance to the nearest
  // non-trim pixel) is a patch of something pale, not trim. Removed along with its rim.
  const maxThick = Math.max(6, h * 0.06)
  const empty = new Uint8Array(n)
  for (let i = 0; i < n; i++) empty[i] = mask[i] > 0 ? 0 : 1
  const inset = distanceFrom(empty, w, h)
  const core = new Uint8Array(n)
  let anyCore = false
  for (let i = 0; i < n; i++) if (inset[i] > maxThick / 2) { core[i] = 1; anyCore = true }
  if (anyCore) {
    const fromCore = distanceFrom(core, w, h)
    for (let i = 0; i < n; i++) if (fromCore[i] <= maxThick / 2 + 1) mask[i] = 0
  }
  let kept = 0
  components(w, h, (i) => mask[i] > 0, (pix, cnt) => {
    if (cnt < minPiece) for (let k = 0; k < cnt; k++) mask[pix[k]] = 0
    else kept += cnt
  })
  if (kept < n * 0.0015) return { found: false, reason: 'too-little' }
  // Tidy with superpixels: patches that are mostly trim become all trim, patches with only a few stray pixels none.
  if (sp) {
    const share = superpixelMeans(sp, mask)
    for (let i = 0; i < n; i++) {
      const f = share[sp.labels[i]]
      if (f >= 0.5) mask[i] = 1
      else if (f < 0.2) mask[i] = 0
    }
  }
  return { found: true, mask, hex: labToHex(trimLab) }
}
