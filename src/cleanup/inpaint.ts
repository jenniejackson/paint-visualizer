/**
 * Clutter removal, the parts that don't need a model: which part of the photo
 * to send to the inpainting model, resizing to and from its input size, and
 * blending its answer back into the photo as a patch.
 *
 * Pure functions on plain arrays (no DOM), so they run in the worker and in
 * tests. The model itself is behind `Inpainter` (see inpaint.worker.ts).
 */

export interface Rect { x0: number; y0: number; x1: number; y1: number }

/** RGBA pixels, row-major. */
export interface Rgba { width: number; height: number; data: Uint8ClampedArray }

/**
 * Fills the hole in `image` (crop-sized RGBA) where `hole` is 255, returning
 * RGBA pixels of the same size. Pixels outside the hole may come back
 * slightly changed; only the hole (plus a soft rim) is used.
 */
export type Inpainter = (image: Rgba, hole: Uint8Array) => Promise<Rgba>

/** Inpainting models work at 512 × 512. */
export const MODEL_SIZE = 512

/**
 * How far the marked area is grown before filling, as a fraction of the
 * photo's long side (at least 4 px). Selections hug an object's edge; growing
 * them takes in the edge pixels and a little of the contact shadow, which
 * otherwise leave a faint ghost outline.
 */
export const GROW = 0.005
/** Width of the soft blend between the filled area and the photo around it. */
export const BLEND = 0.003

export function growRadius(width: number, height: number): number {
  return Math.max(4, Math.round(Math.max(width, height) * GROW))
}
export function blendRadius(width: number, height: number): number {
  return Math.max(2, Math.round(Math.max(width, height) * BLEND))
}

/** Bounding box of non-zero pixels, or null. */
export function bounds(mask: Uint8Array, width: number, height: number): Rect | null {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      if (!mask[row + x]) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      y1 = y
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 }
}

/**
 * The square-ish part of the photo the model sees: the marked area with about
 * as much again of its surroundings on every side (the model fills the hole
 * from what's around it), at least 512 px (so small things are filled at full
 * detail), kept inside the photo.
 */
export function planCrop(area: Rect, width: number, height: number, minSide = MODEL_SIZE): Rect {
  const bw = area.x1 - area.x0, bh = area.y1 - area.y0
  const side = Math.max(minSide, Math.round(Math.max(bw, bh) * 2))
  const cw = Math.min(width, Math.max(side, bw)), ch = Math.min(height, Math.max(side, bh))
  const cx = (area.x0 + area.x1) / 2, cy = (area.y0 + area.y1) / 2
  const x0 = Math.round(Math.min(width - cw, Math.max(0, cx - cw / 2)))
  const y0 = Math.round(Math.min(height - ch, Math.max(0, cy - ch / 2)))
  return { x0, y0, x1: x0 + cw, y1: y0 + ch }
}

/** Binary mask (0/255) grown by `r` px with round corners (chamfer distance). */
export function dilate(mask: Uint8Array, width: number, height: number, r: number): Uint8Array {
  const out = new Uint8Array(mask.length)
  if (r <= 0) {
    for (let i = 0; i < mask.length; i++) out[i] = mask[i] >= 128 ? 255 : 0
    return out
  }
  // Two-pass 3-4 chamfer distance to the nearest marked pixel (in thirds of a pixel).
  const INF = 1 << 28
  const d = new Int32Array(mask.length)
  for (let i = 0; i < mask.length; i++) d[i] = mask[i] >= 128 ? 0 : INF
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      let v = d[i]
      if (!v) continue
      if (x > 0) v = Math.min(v, d[i - 1] + 3)
      if (y > 0) {
        v = Math.min(v, d[i - width] + 3)
        if (x > 0) v = Math.min(v, d[i - width - 1] + 4)
        if (x < width - 1) v = Math.min(v, d[i - width + 1] + 4)
      }
      d[i] = v
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const i = y * width + x
      let v = d[i]
      if (!v) continue
      if (x < width - 1) v = Math.min(v, d[i + 1] + 3)
      if (y < height - 1) {
        v = Math.min(v, d[i + width] + 3)
        if (x < width - 1) v = Math.min(v, d[i + width + 1] + 4)
        if (x > 0) v = Math.min(v, d[i + width - 1] + 4)
      }
      d[i] = v
    }
  }
  const limit = r * 3
  for (let i = 0; i < d.length; i++) out[i] = d[i] <= limit ? 255 : 0
  return out
}

/** Separable box blur (two passes, near-Gaussian) of a 0..255 mask. */
export function soften(mask: Uint8Array, width: number, height: number, r: number): Uint8Array {
  const a = mask.slice()
  if (r <= 0) return a
  const b = new Uint8Array(a.length)
  const pass = (src: Uint8Array, dst: Uint8Array, horizontal: boolean) => {
    const len = horizontal ? width : height, lines = horizontal ? height : width, step = horizontal ? 1 : width
    const div = 2 * r + 1
    for (let l = 0; l < lines; l++) {
      const base = horizontal ? l * width : l
      let acc = 0
      for (let k = -r; k <= r; k++) acc += src[base + Math.min(len - 1, Math.max(0, k)) * step]
      for (let i = 0; i < len; i++) {
        dst[base + i * step] = Math.round(acc / div)
        acc += src[base + Math.min(len - 1, i + r + 1) * step] - src[base + Math.max(0, i - r) * step]
      }
    }
  }
  for (let k = 0; k < 2; k++) { pass(a, b, true); pass(b, a, false) }
  return a
}

/**
 * Resize RGBA pixels: area averaging when shrinking (no aliasing on tile,
 * carpet or wood grain), bilinear when enlarging.
 */
export function resample(src: Rgba, dw: number, dh: number): Rgba {
  const { width: sw, height: sh, data: s } = src
  const out = new Uint8ClampedArray(dw * dh * 4)
  if (sw === dw && sh === dh) { out.set(s); return { width: dw, height: dh, data: out } }
  // Each axis independently: weights of source pixels for each output pixel.
  const axis = (sn: number, dn: number) => {
    const taps: { i: number[]; w: number[] }[] = []
    const scale = sn / dn
    for (let o = 0; o < dn; o++) {
      const i: number[] = [], w: number[] = []
      if (scale > 1) {
        const a = o * scale, b = a + scale
        for (let k = Math.floor(a); k < Math.ceil(b) && k < sn; k++) {
          const wt = Math.min(b, k + 1) - Math.max(a, k)
          if (wt > 0) { i.push(k); w.push(wt / scale) }
        }
      } else {
        const c = Math.max(0, Math.min(sn - 1, (o + 0.5) * scale - 0.5))
        const k = Math.floor(c), f = c - k
        i.push(k); w.push(1 - f)
        if (k + 1 < sn && f > 0) { i.push(k + 1); w.push(f) }
      }
      taps.push({ i, w })
    }
    return taps
  }
  const xs = axis(sw, dw), ys = axis(sh, dh)
  // Horizontal pass into a float buffer, then vertical.
  const tmp = new Float32Array(dw * sh * 4)
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < dw; x++) {
      const t = xs[x]
      let r = 0, g = 0, b = 0, a = 0
      for (let k = 0; k < t.i.length; k++) {
        const j = (y * sw + t.i[k]) * 4, wt = t.w[k]
        r += s[j] * wt; g += s[j + 1] * wt; b += s[j + 2] * wt; a += s[j + 3] * wt
      }
      const o = (y * dw + x) * 4
      tmp[o] = r; tmp[o + 1] = g; tmp[o + 2] = b; tmp[o + 3] = a
    }
  }
  for (let y = 0; y < dh; y++) {
    const t = ys[y]
    for (let x = 0; x < dw; x++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let k = 0; k < t.i.length; k++) {
        const j = (t.i[k] * dw + x) * 4, wt = t.w[k]
        r += tmp[j] * wt; g += tmp[j + 1] * wt; b += tmp[j + 2] * wt; a += tmp[j + 3] * wt
      }
      const o = (y * dw + x) * 4
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a
    }
  }
  return { width: dw, height: dh, data: out }
}

/**
 * Shrink a hole mask for the model: a model pixel is part of the hole if any
 * photo pixel it covers is, so nothing marked is left showing.
 */
export function shrinkHole(hole: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  const out = new Uint8Array(dw * dh)
  for (let y = 0; y < dh; y++) {
    const ya = Math.floor((y * sh) / dh), yb = Math.max(ya + 1, Math.ceil(((y + 1) * sh) / dh))
    for (let x = 0; x < dw; x++) {
      const xa = Math.floor((x * sw) / dw), xb = Math.max(xa + 1, Math.ceil(((x + 1) * sw) / dw))
      let v = 0
      for (let yy = ya; yy < yb && !v; yy++) for (let xx = xa; xx < xb; xx++) if (hole[yy * sw + xx]) { v = 255; break }
      out[y * dw + x] = v
    }
  }
  return out
}

/** Copy a rectangle out of RGBA pixels. */
export function cropRgba(img: Rgba, r: Rect): Rgba {
  const w = r.x1 - r.x0, h = r.y1 - r.y0
  const out = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) out.set(img.data.subarray(((r.y0 + y) * img.width + r.x0) * 4, ((r.y0 + y) * img.width + r.x1) * 4), y * w * 4)
  return { width: w, height: h, data: out }
}

function cropMask(m: Uint8Array, width: number, r: Rect): Uint8Array {
  const w = r.x1 - r.x0, h = r.y1 - r.y0
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) out.set(m.subarray((r.y0 + y) * width + r.x0, (r.y0 + y) * width + r.x1), y * w)
  return out
}

/** A filled-in piece of the photo: RGBA whose alpha says how much of it covers the photo. */
export interface Patch { x: number; y: number; image: Rgba }

/**
 * Remove what `mask` marks (photo-sized, 0..255) from `photo`: grow the mark,
 * fill it with `inpaint` on a crop around it, and return the filled pixels as
 * a patch with soft edges, trimmed to where it changes the photo.
 * Returns null if nothing is marked.
 */
export async function removeArea(photo: Rgba, mask: Uint8Array, inpaint: Inpainter): Promise<Patch | null> {
  const { width, height } = photo
  const marked = bounds(mask, width, height)
  if (!marked) return null
  const grow = growRadius(width, height), blend = blendRadius(width, height)
  const pad = grow + 2 * blend + 2
  const area = { x0: Math.max(0, marked.x0 - pad), y0: Math.max(0, marked.y0 - pad), x1: Math.min(width, marked.x1 + pad), y1: Math.min(height, marked.y1 + pad) }
  const crop = planCrop(area, width, height)
  const cw = crop.x1 - crop.x0, ch = crop.y1 - crop.y0
  const hole = dilate(cropMask(mask, width, crop), cw, ch, grow)
  const filled = await inpaint(cropRgba(photo, crop), hole)
  if (filled.width !== cw || filled.height !== ch) throw new Error('The model returned the wrong size.')
  // Fully replace the hole, fading into the photo just outside it.
  const alpha = soften(dilate(hole, cw, ch, blend), cw, ch, Math.max(1, Math.round(blend / 2)))
  for (let i = 0; i < alpha.length; i++) if (hole[i]) alpha[i] = 255
  const used = bounds(alpha, cw, ch)!
  const pw = used.x1 - used.x0, ph = used.y1 - used.y0
  const out = new Uint8ClampedArray(pw * ph * 4)
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const si = (used.y0 + y) * cw + used.x0 + x, o = (y * pw + x) * 4
      out[o] = filled.data[si * 4]
      out[o + 1] = filled.data[si * 4 + 1]
      out[o + 2] = filled.data[si * 4 + 2]
      out[o + 3] = alpha[si]
    }
  }
  return { x: crop.x0 + used.x0, y: crop.y0 + used.y0, image: { width: pw, height: ph, data: out } }
}

/** Draw a patch onto RGBA pixels in place ("over" compositing). */
export function applyPatch(photo: Rgba, p: Patch): void {
  const { width: pw, height: ph, data } = p.image
  for (let y = 0; y < ph; y++) {
    const py = p.y + y
    if (py < 0 || py >= photo.height) continue
    for (let x = 0; x < pw; x++) {
      const px = p.x + x
      if (px < 0 || px >= photo.width) continue
      const s = (y * pw + x) * 4, a = data[s + 3] / 255
      if (!a) continue
      const d = (py * photo.width + px) * 4
      for (let c = 0; c < 3; c++) photo.data[d + c] = data[s + c] * a + photo.data[d + c] * (1 - a)
    }
  }
}

// ----- model input/output ----------------------------------------------------

/**
 * LaMa: fixed 512 × 512 input. The crop is resized to 512, filled, and the
 * result resized back to the crop's size. Holes in big crops come back a
 * little softer than the photo around them, because they're filled at 512 px.
 *
 * `run` gets the model inputs (image 0..1 CHW with the hole blanked, mask
 * 1 = fill) and returns its RGB output (CHW, either 0..1 or 0..255).
 */
export async function lamaInpaint(image: Rgba, hole: Uint8Array, run: (img: Float32Array, mask: Float32Array) => Promise<Float32Array>): Promise<Rgba> {
  const S = MODEL_SIZE, n = S * S
  const small = resample(image, S, S)
  const smallHole = shrinkHole(hole, image.width, image.height, S, S)
  const img = new Float32Array(3 * n), msk = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const h = smallHole[i] ? 1 : 0
    msk[i] = h
    for (let c = 0; c < 3; c++) img[c * n + i] = h ? 0 : small.data[i * 4 + c] / 255
  }
  const out = await run(img, msk)
  return resample(fromChw(out, S, S), image.width, image.height)
}

/** RGB CHW model output (0..1 or 0..255) to RGBA. Throws if it isn't a usable picture. */
export function fromChw(out: ArrayLike<number>, w: number, h: number): Rgba {
  const n = w * h
  let max = 0, bad = 0
  for (let i = 0; i < 3 * n; i++) {
    const v = out[i]
    if (!Number.isFinite(v)) bad++
    else if (v > max) max = v
  }
  if (bad > 0 || max <= 0) throw new Error('The model returned an empty picture.')
  const scale = max <= 1.5 ? 255 : 1
  const data = new Uint8ClampedArray(n * 4)
  for (let i = 0; i < n; i++) {
    data[i * 4] = out[i] * scale
    data[i * 4 + 1] = out[n + i] * scale
    data[i * 4 + 2] = out[2 * n + i] * scale
    data[i * 4 + 3] = 255
  }
  return { width: w, height: h, data }
}

/** RGBA to RGB CHW bytes (for MI-GAN, which takes uint8 input at any size). */
export function toChwBytes(img: Rgba): Uint8Array {
  const n = img.width * img.height
  const out = new Uint8Array(3 * n)
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = img.data[i * 4 + c]
  return out
}
