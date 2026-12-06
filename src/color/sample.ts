/**
 * Eyedropper: the average colour of a small square of pixels.
 * Averaging in linear light (not on the gamma-encoded values) gives the colour
 * the eye would see if the area were blurred, and smooths out photo noise.
 */
import { SRGB8_TO_LINEAR, linearToSrgb } from './srgb'
import type { RGB8 } from './lab'
import type { RGBAImage } from './whiteBalance'

export function sampleAverage(img: RGBAImage, x: number, y: number, radius = 2): RGB8 | null {
  const cx = Math.floor(x), cy = Math.floor(y)
  let r = 0, g = 0, b = 0, n = 0
  for (let yy = cy - radius; yy <= cy + radius; yy++) {
    if (yy < 0 || yy >= img.height) continue
    for (let xx = cx - radius; xx <= cx + radius; xx++) {
      if (xx < 0 || xx >= img.width) continue
      const i = (yy * img.width + xx) * 4
      r += SRGB8_TO_LINEAR[img.data[i]]
      g += SRGB8_TO_LINEAR[img.data[i + 1]]
      b += SRGB8_TO_LINEAR[img.data[i + 2]]
      n++
    }
  }
  if (n === 0) return null
  return [r, g, b].map((v) => Math.round(255 * linearToSrgb(v / n))) as RGB8
}
