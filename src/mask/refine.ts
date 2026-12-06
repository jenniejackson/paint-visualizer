/**
 * Edge refinement for masks and per-pixel probabilities: an edge-aware
 * "guided filter" (He et al., 2010) that snaps soft, blocky model output to
 * the edges in the photo, plus the small image helpers it needs.
 *
 * Pure and DOM-free so it runs in workers and tests. Used by automatic
 * surface detection and tap-to-select (and later clutter removal).
 */

/** Grayscale guide in 0..1 from RGBA pixels. */
export function toGray(rgba: ArrayLike<number>, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height)
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    out[i] = (0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]) / 255
  }
  return out
}

/**
 * Mean over a (2r+1)² window, clipped at the borders (each output divides by
 * the number of pixels actually inside the image). O(n) regardless of r.
 */
export function boxMean(src: Float32Array, width: number, height: number, r: number, out: Float32Array = new Float32Array(src.length)): Float32Array {
  const tmp = new Float32Array(src.length)
  // Horizontal running sums.
  for (let y = 0; y < height; y++) {
    const row = y * width
    let sum = 0
    const lim = Math.min(r, width - 1)
    for (let x = 0; x <= lim; x++) sum += src[row + x]
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(width - 1, x + r)
      tmp[row + x] = sum / (x1 - x0 + 1)
      if (x + r + 1 < width) sum += src[row + x + r + 1]
      if (x - r >= 0) sum -= src[row + x - r]
    }
  }
  // Vertical running sums of the horizontal means.
  for (let x = 0; x < width; x++) {
    let sum = 0
    const lim = Math.min(r, height - 1)
    for (let y = 0; y <= lim; y++) sum += tmp[y * width + x]
    for (let y = 0; y < height; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(height - 1, y + r)
      out[y * width + x] = sum / (y1 - y0 + 1)
      if (y + r + 1 < height) sum += tmp[(y + r + 1) * width + x]
      if (y - r >= 0) sum -= tmp[(y - r) * width + x]
    }
  }
  return out
}

/**
 * Guided filter: smooths `p` while following edges in the guide image `I`
 * (both width × height, I in 0..1). `eps` sets how strong an edge must be to
 * be kept (≈ variance; 1e-3 keeps fairly faint edges).
 */
export function guidedFilter(I: Float32Array, p: Float32Array, width: number, height: number, r: number, eps: number): Float32Array {
  const n = I.length
  const meanI = boxMean(I, width, height, r)
  const meanP = boxMean(p, width, height, r)
  const tmp = new Float32Array(n)
  for (let i = 0; i < n; i++) tmp[i] = I[i] * p[i]
  const corrIP = boxMean(tmp, width, height, r)
  for (let i = 0; i < n; i++) tmp[i] = I[i] * I[i]
  const corrII = boxMean(tmp, width, height, r)
  const a = corrIP // reuse buffers
  const b = corrII
  for (let i = 0; i < n; i++) {
    const varI = corrII[i] - meanI[i] * meanI[i]
    const covIP = corrIP[i] - meanI[i] * meanP[i]
    const ai = covIP / (varI + eps)
    a[i] = ai
    b[i] = meanP[i] - ai * meanI[i]
  }
  const meanA = boxMean(a, width, height, r, meanI)
  const meanB = boxMean(b, width, height, r, meanP)
  const q = tmp
  for (let i = 0; i < n; i++) q[i] = meanA[i] * I[i] + meanB[i]
  return q
}

/** Bilinear resize of a single-channel float image (pixel centres aligned). */
export function resizeFloat(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const out = new Float32Array(dw * dh)
  const sx = sw / dw, sy = sh / dh
  const xs0 = new Int32Array(dw), xs1 = new Int32Array(dw), fx = new Float32Array(dw)
  for (let x = 0; x < dw; x++) {
    const u = Math.min(sw - 1, Math.max(0, (x + 0.5) * sx - 0.5))
    xs0[x] = Math.floor(u)
    xs1[x] = Math.min(sw - 1, xs0[x] + 1)
    fx[x] = u - xs0[x]
  }
  for (let y = 0; y < dh; y++) {
    const v = Math.min(sh - 1, Math.max(0, (y + 0.5) * sy - 0.5))
    const y0 = Math.floor(v), y1 = Math.min(sh - 1, y0 + 1), fy = v - y0
    const r0 = y0 * sw, r1 = y1 * sw, o = y * dw
    for (let x = 0; x < dw; x++) {
      const a = src[r0 + xs0[x]] + (src[r0 + xs1[x]] - src[r0 + xs0[x]]) * fx[x]
      const b = src[r1 + xs0[x]] + (src[r1 + xs1[x]] - src[r1 + xs0[x]]) * fx[x]
      out[o + x] = a + (b - a) * fy
    }
  }
  return out
}

/**
 * Turn a probability map (0..1, any size) into a full-size mask with a soft,
 * roughly one-pixel edge at p = 0.5. `steep` sets how quickly it goes from
 * 0 to 255 around the edge.
 */
export function probToMask(prob: Float32Array, pw: number, ph: number, width: number, height: number, steep = 6): Uint8Array {
  const up = pw === width && ph === height ? prob : resizeFloat(prob, pw, ph, width, height)
  const out = new Uint8Array(width * height)
  for (let i = 0; i < out.length; i++) {
    const v = (up[i] - 0.5) * steep + 0.5
    out[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255)
  }
  return out
}

/** Refine a 0/1-ish probability map against the photo's edges (guide in 0..1). */
export function refineProb(guide: Float32Array, prob: Float32Array, width: number, height: number, r: number, eps = 1e-3): Float32Array {
  const q = guidedFilter(guide, prob, width, height, r, eps)
  for (let i = 0; i < q.length; i++) q[i] = q[i] < 0 ? 0 : q[i] > 1 ? 1 : q[i]
  return q
}
