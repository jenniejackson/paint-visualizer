/** Draw masks as a tinted, outlined overlay canvas (photo-sized). */

export interface OverlayLayer {
  data: Uint8Array
  tint: [number, number, number]
  /** 0..1 fill opacity. */
  alpha: number
  /** Draw a light outline along the edge. */
  outline?: boolean
}

export function drawMaskOverlay(layers: OverlayLayer[], width: number, height: number, into?: HTMLCanvasElement | null): HTMLCanvasElement {
  const c = into ?? document.createElement('canvas')
  if (c.width !== width || c.height !== height) { c.width = width; c.height = height }
  const img = new ImageData(width, height)
  const px = img.data
  for (const { data, tint, alpha, outline } of layers) {
    if (data.length !== width * height) continue
    for (let y = 0; y < height; y++) {
      const row = y * width
      for (let x = 0; x < width; x++) {
        const i = row + x
        const v = data[i]
        if (!v) continue
        const o = i * 4
        let a = (v / 255) * alpha, r = tint[0], g = tint[1], b = tint[2]
        if (outline && v >= 128 && (
          (x > 0 && data[i - 1] < 128) || (x < width - 1 && data[i + 1] < 128) ||
          (y > 0 && data[i - width] < 128) || (y < height - 1 && data[i + width] < 128))) {
          r = g = b = 255
          a = 1
        }
        // "over" compositing of this layer onto what's there.
        const da = px[o + 3] / 255
        const oa = a + da * (1 - a)
        if (oa <= 0) continue
        px[o] = (r * a + px[o] * da * (1 - a)) / oa
        px[o + 1] = (g * a + px[o + 1] * da * (1 - a)) / oa
        px[o + 2] = (b * a + px[o + 2] * da * (1 - a)) / oa
        px[o + 3] = oa * 255
      }
    }
  }
  c.getContext('2d')!.putImageData(img, 0, 0)
  return c
}
