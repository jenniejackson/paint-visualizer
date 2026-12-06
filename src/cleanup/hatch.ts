/**
 * The "will be removed" overlay: diagonal black-and-white hatching with a
 * white outline. Neutral on purpose (no tint), so it can't be mistaken for a
 * surface being painted, and stays visible on any floor or counter.
 */

/** Stripe period in image pixels, about 140 stripes across the photo. */
export function hatchPeriod(width: number, height: number): number {
  return Math.max(8, Math.round(Math.max(width, height) / 140))
}

/**
 * Draw the overlay for `mask` (photo-sized, 0..255) into `canvas`, only inside
 * `rect` if given (the rest is left as it is).
 */
export function drawHatch(canvas: HTMLCanvasElement, mask: Uint8Array, width: number, height: number, rect?: { x0: number; y0: number; x1: number; y1: number }): void {
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
  const x0 = Math.max(0, rect?.x0 ?? 0), y0 = Math.max(0, rect?.y0 ?? 0)
  const x1 = Math.min(width, rect?.x1 ?? width), y1 = Math.min(height, rect?.y1 ?? height)
  if (x1 <= x0 || y1 <= y0) return
  const w = x1 - x0, h = y1 - y0
  const img = new ImageData(w, h)
  const px = img.data
  const period = hatchPeriod(width, height), half = period / 2
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * width + x
      const v = mask[i]
      if (!v) continue
      const o = ((y - y0) * w + (x - x0)) * 4
      const edge = v >= 128 && (
        (x > 0 && mask[i - 1] < 128) || (x < width - 1 && mask[i + 1] < 128) ||
        (y > 0 && mask[i - width] < 128) || (y < height - 1 && mask[i + width] < 128))
      if (edge) {
        px[o] = px[o + 1] = px[o + 2] = 255
        px[o + 3] = 255
        continue
      }
      const light = (x + y) % period < half
      const c = light ? 255 : 20
      px[o] = px[o + 1] = px[o + 2] = c
      px[o + 3] = Math.round((light ? 0.5 : 0.42) * v)
    }
  }
  canvas.getContext('2d')!.putImageData(img, x0, y0)
}
