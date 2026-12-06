/**
 * Straightening photos for the final room view: find the room's straight
 * edges (door frames, wall corners, window casings), then work out the tilt
 * (roll) and the vertical keystone (camera pointed up or down) that make
 * vertical edges upright. Pure functions, tested in tests/straighten.test.ts.
 *
 * Coordinates are centred on the photo and divided by half its long side, so
 * values don't depend on the photo's size.
 *
 * The correction maps an output point (x, y) back to the photo as:
 *   1. keystone:  d = 1 + v·y + h·x;  (x1, y1) = (x / d, y / d)
 *   2. rotation by φ = roll:  source = (x1·cosφ + y1·sinφ, −x1·sinφ + y1·cosφ)
 * A vertical output line x = c then appears in the photo with slope
 * dx/dy ≈ tanφ − c·v, which is what the edges are fitted to.
 */

export interface Straighten {
  /** Tilt in degrees (positive: the photo's verticals lean right going down). */
  roll: number
  /** Vertical keystone (camera pointed up or down). Around −0.3 to 0.3. */
  vertical: number
  /** Horizontal keystone (camera turned left or right). Manual only. */
  horizontal: number
}

export const NO_STRAIGHTEN: Straighten = { roll: 0, vertical: 0, horizontal: 0 }
export const MAX_ROLL = 15
export const MAX_KEYSTONE = 0.35

export interface Line {
  /** Position where the line crosses the middle row (verticals) or column (horizontals), normalised. */
  at: number
  /** Slope: dx/dy for verticals, dy/dx for horizontals. */
  slope: number
  /** Votes: how much of the line is supported by edges (normalised length). */
  weight: number
}

export interface Gray {
  width: number
  height: number
  /** 0..255 brightness, one per pixel. */
  data: Float32Array
}

/** Brightness of an RGBA image, scaled down so its long side is at most `maxSide` (box average). */
export function toGray(rgba: Uint8ClampedArray, width: number, height: number, maxSide = 640): Gray {
  const k = Math.max(1, Math.ceil(Math.max(width, height) / maxSide))
  const w = Math.floor(width / k), h = Math.floor(height / k)
  const data = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0
      for (let yy = 0; yy < k; yy++) {
        let i = ((y * k + yy) * width + x * k) * 4
        for (let xx = 0; xx < k; xx++, i += 4) s += 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]
      }
      data[y * w + x] = s / (k * k)
    }
  }
  return { width: w, height: h, data }
}

/**
 * Straight lines near vertical (within ±20°) or near horizontal, found with a
 * Hough transform over strong edges whose direction agrees with the line.
 */
export function findLines(img: Gray, dir: 'vertical' | 'horizontal', opts: { maxAngle?: number; minLength?: number; max?: number } = {}): Line[] {
  const { width: w, height: h, data } = img
  const maxAngle = opts.maxAngle ?? 20
  const vertical = dir === 'vertical'
  // Along = the direction the line runs (y for verticals); across = the other.
  const alongLen = vertical ? h : w
  const acrossLen = vertical ? w : h
  const L = Math.max(w, h) / 2
  const minLength = opts.minLength ?? 0.22 // fraction of the along size
  const step = 0.25
  const nT = Math.round((2 * maxAngle) / step) + 1
  const slopes = Float32Array.from({ length: nT }, (_, i) => Math.tan(((-maxAngle + i * step) * Math.PI) / 180))
  // Accumulator over (slope, position across at the middle), 1 px bins with a margin for sloped lines.
  const margin = Math.ceil(alongLen * Math.tan((maxAngle * Math.PI) / 180) / 2) + 2
  const nP = acrossLen + 2 * margin
  const acc = new Float32Array(nT * nP)

  // Edge strength and direction (Sobel); keep edges that cross the line direction.
  const mags: number[] = []
  const pts: { a: number; c: number; t: number; m: number }[] = []
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const gx = data[i - w + 1] + 2 * data[i + 1] + data[i + w + 1] - data[i - w - 1] - 2 * data[i - 1] - data[i + w - 1]
      const gy = data[i + w - 1] + 2 * data[i + w] + data[i + w + 1] - data[i - w - 1] - 2 * data[i - w] - data[i - w + 1]
      const m = Math.hypot(gx, gy)
      if (m < 40) continue
      // For a vertical line the gradient is mostly horizontal: slope dx/dy = -gy/gx.
      const gA = vertical ? gx : gy, gC = vertical ? gy : gx
      if (Math.abs(gA) < Math.abs(gC) * 2) continue
      const t = -gC / gA
      if (Math.abs(t) > Math.tan(((maxAngle + 3) * Math.PI) / 180)) continue
      mags.push(m)
      pts.push({ a: (vertical ? y : x) - alongLen / 2, c: vertical ? x : y, t, m })
    }
  }
  if (!pts.length) return []
  const tol = Math.tan((5 * Math.PI) / 180)
  for (const p of pts) {
    for (let k = 0; k < nT; k++) {
      if (Math.abs(slopes[k] - p.t) > tol) continue
      const pos = Math.round(p.c - slopes[k] * p.a) + margin
      if (pos >= 0 && pos < nP) acc[k * nP + pos] += 1
    }
  }
  // Smooth over neighbouring positions (an edge is 1–2 px wide) and pick peaks.
  const minVotes = minLength * alongLen
  const peaks: { k: number; p: number; v: number }[] = []
  for (let k = 0; k < nT; k++) {
    for (let p = 1; p < nP - 1; p++) {
      const v = acc[k * nP + p] + 0.5 * (acc[k * nP + p - 1] + acc[k * nP + p + 1])
      if (v >= minVotes) peaks.push({ k, p, v })
    }
  }
  peaks.sort((a, b) => b.v - a.v)
  const chosen: typeof peaks = []
  const max = opts.max ?? 24
  for (const pk of peaks) {
    // One line per edge: skip peaks that stay near a stronger line anywhere along it
    // (the other side of the same frame, or the same edge at a slightly different angle).
    const half = alongLen / 2
    const near = (c: { k: number; p: number }) =>
      Math.abs(c.p - pk.p) < 12 || Math.abs(c.p + slopes[c.k] * half - (pk.p + slopes[pk.k] * half)) < 12 || Math.abs(c.p - slopes[c.k] * half - (pk.p - slopes[pk.k] * half)) < 12
    if (chosen.some(near)) continue
    chosen.push(pk)
    if (chosen.length >= max) break
  }
  return chosen.map((c) => ({
    at: (c.p - margin - acrossLen / 2) / L,
    slope: slopes[c.k],
    weight: c.v / alongLen,
  }))
}

function weightedMedian(values: { v: number; w: number }[]): number {
  const s = values.slice().sort((a, b) => a.v - b.v)
  const total = s.reduce((t, x) => t + x.w, 0)
  let acc = 0
  for (const x of s) {
    acc += x.w
    if (acc >= total / 2) return x.v
  }
  return 0
}

/**
 * Tilt and vertical keystone from the vertical edges (slope = tanφ − at·v),
 * fitted by weighted least squares after dropping outliers. With too few
 * vertical edges, the tilt comes from horizontal ones and keystone is left at 0.
 */
export function estimateStraighten(verticals: Line[], horizontals: Line[] = []): Straighten & { confidence: 'good' | 'rough' | 'none' } {
  const clampRoll = (d: number) => Math.max(-MAX_ROLL, Math.min(MAX_ROLL, d))
  if (verticals.length >= 2) {
    let lines = verticals
    for (let round = 0; round < 2; round++) {
      const fit = fitLine(lines)
      const res = lines.map((l) => Math.abs(l.slope - (fit.a + fit.b * l.at)))
      const cut = Math.max(0.02, weightedMedian(res.map((r, i) => ({ v: r, w: lines[i].weight }))) * 3)
      const kept = lines.filter((_, i) => res[i] <= cut)
      if (kept.length >= 2) lines = kept
    }
    const spread = Math.sqrt(weighted(lines, (l) => l.at * l.at) - weighted(lines, (l) => l.at) ** 2)
    if (spread > 0.12 && lines.length >= 3) {
      const { a, b } = fitLine(lines)
      const vertical = Math.max(-MAX_KEYSTONE, Math.min(MAX_KEYSTONE, -b))
      return { roll: clampRoll((Math.atan(a) * 180) / Math.PI), vertical, horizontal: 0, confidence: 'good' }
    }
    // Edges all in one place: trust the tilt only.
    const a = weightedMedian(lines.map((l) => ({ v: l.slope, w: l.weight })))
    return { roll: clampRoll((Math.atan(a) * 180) / Math.PI), vertical: 0, horizontal: 0, confidence: 'rough' }
  }
  if (horizontals.length >= 2) {
    // Horizontal edges converge in perspective; the middle of the spread is close to level.
    const a = weightedMedian(horizontals.map((l) => ({ v: l.slope, w: l.weight })))
    // A horizontal line y = y0 + t·x is level after turning by −atan(t); in vertical terms that's roll = −atan(t).
    return { roll: clampRoll((-Math.atan(a) * 180) / Math.PI), vertical: 0, horizontal: 0, confidence: 'rough' }
  }
  return { ...NO_STRAIGHTEN, confidence: 'none' }
}

function weighted(lines: Line[], f: (l: Line) => number): number {
  const w = lines.reduce((s, l) => s + l.weight, 0) || 1
  return lines.reduce((s, l) => s + l.weight * f(l), 0) / w
}

/** Weighted least squares fit of slope = a + b·at. */
function fitLine(lines: Line[]): { a: number; b: number } {
  const mx = weighted(lines, (l) => l.at)
  const my = weighted(lines, (l) => l.slope)
  const sxx = weighted(lines, (l) => (l.at - mx) ** 2)
  const sxy = weighted(lines, (l) => (l.at - mx) * (l.slope - my))
  const b = sxx > 1e-6 ? sxy / sxx : 0
  return { a: my - b * mx, b }
}

/** Where an output point (normalised) comes from in the photo (normalised). */
export function sourcePoint(s: Straighten, x: number, y: number): [number, number] {
  const d = 1 + s.vertical * y + s.horizontal * x
  const x1 = x / d, y1 = y / d
  const phi = (s.roll * Math.PI) / 180
  const c = Math.cos(phi), sn = Math.sin(phi)
  return [x1 * c + y1 * sn, -x1 * sn + y1 * c]
}

export function isStraight(s: Straighten): boolean {
  return Math.abs(s.roll) < 0.05 && Math.abs(s.vertical) < 0.002 && Math.abs(s.horizontal) < 0.002
}

/**
 * How much to zoom in so the straightened photo has no empty corners
 * (checks points along the frame's edges).
 */
export function cropZoom(s: Straighten, width: number, height: number): number {
  const L = Math.max(width, height) / 2
  const hw = width / 2 / L, hh = height / 2 / L
  const inside = (z: number) => {
    for (let i = 0; i <= 24; i++) {
      const t = -1 + (2 * i) / 24
      for (const [x, y] of [[t * hw, -hh], [t * hw, hh], [-hw, t * hh], [hw, t * hh]]) {
        const [sx, sy] = sourcePoint(s, x / z, y / z)
        if (Math.abs(sx) > hw + 1e-6 || Math.abs(sy) > hh + 1e-6) return false
      }
    }
    return true
  }
  if (inside(1)) return 1
  let lo = 1, hi = 3
  if (!inside(hi)) return hi
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (inside(mid)) hi = mid
    else lo = mid
  }
  return hi
}

/** The straightened, cropped photo (same size), sampled bilinearly. */
export function warpImage(src: Uint8ClampedArray, width: number, height: number, s: Straighten): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length)
  const L = Math.max(width, height) / 2
  const z = cropZoom(s, width, height)
  const cx = width / 2, cy = height / 2
  for (let oy = 0; oy < height; oy++) {
    const y = (oy + 0.5 - cy) / L / z
    for (let ox = 0; ox < width; ox++) {
      const x = (ox + 0.5 - cx) / L / z
      const [nx, ny] = sourcePoint(s, x, y)
      let sx = nx * L + cx - 0.5, sy = ny * L + cy - 0.5
      sx = Math.min(width - 1.001, Math.max(0, sx))
      sy = Math.min(height - 1.001, Math.max(0, sy))
      const x0 = Math.floor(sx), y0 = Math.floor(sy)
      const fx = sx - x0, fy = sy - y0
      const i00 = (y0 * width + x0) * 4, i10 = i00 + 4, i01 = i00 + width * 4, i11 = i01 + 4
      const o = (oy * width + ox) * 4
      for (let c = 0; c < 3; c++) {
        const top = src[i00 + c] + (src[i10 + c] - src[i00 + c]) * fx
        const bot = src[i01 + c] + (src[i11 + c] - src[i01 + c]) * fx
        out[o + c] = top + (bot - top) * fy
      }
      out[o + 3] = 255
    }
  }
  return out
}
