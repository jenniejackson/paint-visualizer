/**
 * Glue for the final room view's look: brightness-matching gains for the
 * room's photos (from their thumbnails, with white balance applied), finding
 * a photo's straightening, and producing the corrected picture.
 */
import { useEffect, useState } from 'react'
import type { Photo } from '../projects/db'
import { repo } from '../projects/repo'
import { applyGains, type Gains } from '../color/whiteBalance'
import { matchGains, photoStats } from './matchPhotos'
import { estimateStraighten, findLines, isStraight, toGray, warpImage, type Straighten } from './straighten'

/** Bump when the detection changes, so stored results are found again. */
export const STRAIGHTEN_VERSION = 1

async function thumbStats(photo: Photo) {
  const bmp = await createImageBitmap(photo.thumb)
  const c = document.createElement('canvas')
  c.width = bmp.width
  c.height = bmp.height
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0)
  bmp.close()
  let px = ctx.getImageData(0, 0, c.width, c.height).data
  c.width = c.height = 0
  const wb = await repo.getWhiteBalance(photo.id)
  if (wb && wb.mode !== 'none' && wb.enabled) px = applyGains(px, wb.gains) as typeof px
  return photoStats(px, 1)
}

/** Gains per photo id that make the photos look like one set; null until worked out. */
export function useLightMatch(photos: Photo[]): Map<string, Gains> | null {
  const [gains, setGains] = useState<Map<string, Gains> | null>(null)
  const key = photos.map((p) => p.id).join(',')
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const stats = await Promise.all(photos.map(thumbStats))
        const g = matchGains(stats)
        if (!cancelled) setGains(new Map(photos.map((p, i) => [p.id, g[i]])))
      } catch (err) {
        console.warn('Photos could not be matched', err)
        if (!cancelled) setGains(new Map())
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the photo ids
  }, [key])
  return gains
}

/** Find a photo's straightening from its (unpainted) pixels. */
export function detectStraighten(pixels: Uint8ClampedArray, width: number, height: number) {
  const gray = toGray(pixels, width, height, 640)
  return { ...estimateStraighten(findLines(gray, 'vertical'), findLines(gray, 'horizontal')), version: STRAIGHTEN_VERSION }
}

/** The painted photo straightened, as a new canvas (light matching is done before painting, see OffscreenPhoto). */
export function correctedCanvas(painted: HTMLCanvasElement, straighten: Straighten | null): HTMLCanvasElement {
  const w = painted.width, h = painted.height
  const out = document.createElement('canvas')
  out.width = w
  out.height = h
  const ctx = out.getContext('2d', { willReadFrequently: true })!
  if (!straighten || isStraight(straighten)) {
    ctx.drawImage(painted, 0, 0)
    return out
  }
  const px = warpImage(painted.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data, w, h, straighten)
  ctx.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0)
  return out
}
