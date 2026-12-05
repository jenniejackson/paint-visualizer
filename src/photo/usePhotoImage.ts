/**
 * Decode a photo's working copy into pixels and produce the display canvas,
 * with white-balance correction applied (in the worker) when enabled.
 */
import { useEffect, useState } from 'react'
import type { Photo } from '../projects/db'
import type { RGBAImage } from '../color/whiteBalance'
import { whiteBalancePixels } from '../workers/imageClient'

export interface PhotoImage {
  /** Uncorrected pixels: white-balance sampling reads from these. */
  base: RGBAImage
  display: HTMLCanvasElement
  version: number
}

export function usePhotoImage(photo: Photo | undefined): { image: PhotoImage | null; error: string | null } {
  const [base, setBase] = useState<RGBAImage | null>(null)
  const [image, setImage] = useState<PhotoImage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const source = photo ? photo.edited ?? photo.working : undefined

  useEffect(() => {
    setBase(null)
    setImage(null)
    setError(null)
    if (!source) return
    let cancelled = false
    ;(async () => {
      try {
        const bmp = await createImageBitmap(source)
        const c = document.createElement('canvas')
        c.width = bmp.width
        c.height = bmp.height
        const ctx = c.getContext('2d', { willReadFrequently: true })!
        ctx.drawImage(bmp, 0, 0)
        bmp.close()
        const data = ctx.getImageData(0, 0, c.width, c.height)
        c.width = 0
        if (!cancelled) setBase({ width: data.width, height: data.height, data: data.data })
      } catch (err) {
        console.error(err)
        if (!cancelled) setError("This photo couldn't be opened.")
      }
    })()
    return () => {
      cancelled = true
    }
  }, [source])

  const wb = photo?.whiteBalance
  const gainsKey = wb && wb.mode !== 'none' && wb.enabled ? wb.gains.join(',') : ''

  useEffect(() => {
    if (!base) return
    let cancelled = false
    ;(async () => {
      let pixels = base.data
      if (gainsKey) {
        const gains = gainsKey.split(',').map(Number) as [number, number, number]
        pixels = await whiteBalancePixels(base.data.slice(), gains)
      }
      if (cancelled) return
      const display = document.createElement('canvas')
      display.width = base.width
      display.height = base.height
      display.getContext('2d')!.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, base.width, base.height), 0, 0)
      setImage((prev) => ({ base, display, version: (prev?.version ?? 0) + 1 }))
    })()
    return () => {
      cancelled = true
    }
  }, [base, gainsKey])

  return { image, error }
}
