/**
 * Light Reflectance Value: how much light a paint reflects, 0 (black) to 100 (white).
 * LRV is the CIE Y (relative luminance) of the paint, so for a colour we only know
 * as a hex we can estimate it from the hex. Behr's published LRVs agree with this
 * estimate to within about ±0.4 on average (checked when the catalogue is built).
 */
import { type RGB8, rgbToXyz } from './lab'

export function estimateLrv(rgb: RGB8): number {
  return Math.round(rgbToXyz(rgb)[1] * 100)
}

export type Lightness = 'light' | 'medium' | 'dark'

/** Common designer bands: light ≥ 60, medium 30–59, dark < 30. */
export function lightnessBand(lrv: number): Lightness {
  if (lrv >= 60) return 'light'
  if (lrv >= 30) return 'medium'
  return 'dark'
}
