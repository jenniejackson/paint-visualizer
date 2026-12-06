/**
 * SLIC superpixels (Achanta et al., 2012): splits a photo into small,
 * compact patches of similar colour whose borders follow the edges in the
 * photo. Averaging a model's blurry per-pixel guesses over each patch makes
 * region borders land on real edges (a wall stops exactly at the door frame)
 * instead of wandering where the model was unsure.
 *
 * Pure and DOM-free (runs in workers and tests).
 */

export interface Superpixels {
  /** Patch index per pixel. */
  labels: Int32Array
  count: number
}

/**
 * @param L,A,B CIELAB planes (w × h)
 * @param step  target patch size in pixels (grid spacing)
 * @param compactness  higher = squarer patches, lower = follow colour more (≈10 for photos)
 */
export function slic(L: Float32Array, A: Float32Array, B: Float32Array, w: number, h: number, step: number, compactness = 10, iterations = 8): Superpixels {
  const n = w * h
  const S = Math.max(2, Math.round(step))
  const gx = Math.max(1, Math.round(w / S)), gy = Math.max(1, Math.round(h / S))
  const k = gx * gy
  const cx = new Float32Array(k), cy = new Float32Array(k), cl = new Float32Array(k), ca = new Float32Array(k), cb = new Float32Array(k)
  // Seed on a grid, nudged to the lowest-gradient pixel nearby (avoids seeding on an edge).
  const grad = (x: number, y: number) => {
    const i = y * w + x
    const r = x < w - 1 ? i + 1 : i, l = x > 0 ? i - 1 : i, d = y < h - 1 ? i + w : i, u = y > 0 ? i - w : i
    return (L[r] - L[l]) ** 2 + (L[d] - L[u]) ** 2 + (A[r] - A[l]) ** 2 + (A[d] - A[u]) ** 2 + (B[r] - B[l]) ** 2 + (B[d] - B[u]) ** 2
  }
  for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
    let bx = Math.min(w - 1, Math.floor((i + 0.5) * (w / gx))), by = Math.min(h - 1, Math.floor((j + 0.5) * (h / gy)))
    let best = Infinity, sx = bx, sy = by
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = Math.min(w - 1, Math.max(0, bx + dx)), y = Math.min(h - 1, Math.max(0, by + dy))
      const g = grad(x, y)
      if (g < best) { best = g; sx = x; sy = y }
    }
    bx = sx; by = sy
    const c = j * gx + i, p = by * w + bx
    cx[c] = bx; cy[c] = by; cl[c] = L[p]; ca[c] = A[p]; cb[c] = B[p]
  }

  const labels = new Int32Array(n).fill(-1)
  const dist = new Float32Array(n)
  const spatial = (compactness / S) ** 2
  const sums = new Float64Array(k * 6)
  for (let it = 0; it < iterations; it++) {
    dist.fill(Infinity)
    for (let c = 0; c < k; c++) {
      const x0 = Math.max(0, Math.floor(cx[c] - S)), x1 = Math.min(w - 1, Math.ceil(cx[c] + S))
      const y0 = Math.max(0, Math.floor(cy[c] - S)), y1 = Math.min(h - 1, Math.ceil(cy[c] + S))
      for (let y = y0; y <= y1; y++) {
        const dy2 = (y - cy[c]) ** 2
        for (let x = x0; x <= x1; x++) {
          const i = y * w + x
          const d = (L[i] - cl[c]) ** 2 + (A[i] - ca[c]) ** 2 + (B[i] - cb[c]) ** 2 + ((x - cx[c]) ** 2 + dy2) * spatial
          if (d < dist[i]) { dist[i] = d; labels[i] = c }
        }
      }
    }
    sums.fill(0)
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const c = labels[i]
      if (c < 0) continue
      const o = c * 6
      sums[o] += x; sums[o + 1] += y; sums[o + 2] += L[i]; sums[o + 3] += A[i]; sums[o + 4] += B[i]; sums[o + 5]++
    }
    for (let c = 0; c < k; c++) {
      const o = c * 6, m = sums[o + 5]
      if (!m) continue
      cx[c] = sums[o] / m; cy[c] = sums[o + 1] / m; cl[c] = sums[o + 2] / m; ca[c] = sums[o + 3] / m; cb[c] = sums[o + 4] / m
    }
  }
  return enforceConnectivity(labels, w, h, Math.max(4, Math.floor((S * S) / 4)))
}

/**
 * Renumber so every patch is one connected piece; pieces smaller than
 * `minSize` join a neighbouring patch.
 */
function enforceConnectivity(labels: Int32Array, w: number, h: number, minSize: number): Superpixels {
  const n = w * h
  const out = new Int32Array(n).fill(-1)
  const stack = new Int32Array(n)
  const piece = new Int32Array(n)
  let next = 0
  for (let s = 0; s < n; s++) {
    if (out[s] >= 0) continue
    const lab = labels[s]
    let sp = 0, cnt = 0
    stack[sp++] = s
    out[s] = next
    let adjacent = -1
    while (sp) {
      const i = stack[--sp]
      piece[cnt++] = i
      const x = i % w
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < n - w ? i + w : -1]
      for (const j of nb) {
        if (j < 0) continue
        if (out[j] >= 0 && out[j] !== next) adjacent = out[j]
        else if (out[j] < 0 && labels[j] === lab) { out[j] = next; stack[sp++] = j }
      }
    }
    if (cnt < minSize && adjacent >= 0) {
      for (let q = 0; q < cnt; q++) out[piece[q]] = adjacent
    } else next++
  }
  return { labels: out, count: next }
}

/** Mean of `values` over each superpixel. */
export function superpixelMeans(sp: Superpixels, values: Float32Array): Float32Array {
  const sum = new Float64Array(sp.count), cnt = new Uint32Array(sp.count)
  for (let i = 0; i < values.length; i++) { sum[sp.labels[i]] += values[i]; cnt[sp.labels[i]]++ }
  const out = new Float32Array(sp.count)
  for (let c = 0; c < sp.count; c++) out[c] = cnt[c] ? sum[c] / cnt[c] : 0
  return out
}
