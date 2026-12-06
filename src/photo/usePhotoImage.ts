/**
 * Decode a photo's working copy into pixels and produce the display canvas,
 * with white-balance correction applied (in the worker) when enabled.
 */
import { useEffect, useRef, useState } from 'react'
import type { Photo, WhiteBalance } from '../projects/db'
import type { RGBAImage } from '../color/whiteBalance'
import { whiteBalancePixels } from '../workers/imageClient'
import { db } from '../projects/db'

export interface PhotoImage {
  /** Uncorrected pixels: white-balance sampling reads from these. */
  base: RGBAImage
  display: HTMLCanvasElement
  version: number
}

export const DAMAGED_PHOTO_MESSAGE =
  "This photo's saved copy is damaged, so it can't be opened. Please delete it and add it again."

export function usePhotoImage(photo: Photo | undefined, wb: WhiteBalance | undefined): { image: PhotoImage | null; error: string | null } {
  const [base, setBase] = useState<RGBAImage | null>(null)
  const [image, setImage] = useState<PhotoImage | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Decode once per photo (and when an edited copy appears), not every time
  // the photo list re-renders with fresh Blob objects.
  const sourceRef = useRef<Blob | undefined>(undefined)
  sourceRef.current = photo ? photo.edited ?? photo.working : undefined
  const sourceKey = photo ? `${photo.id}:${photo.edited ? 'edited' : 'working'}` : ''

  useEffect(() => {
    const source = sourceRef.current
    const photoId = photo?.id
    setBase(null)
    setImage(null)
    setError(null)
    if (!source) return
    let cancelled = false
    ;(async () => {
      try {
        let bmp: ImageBitmap
        try {
          bmp = await createImageBitmap(source)
        } catch (first) {
          // The Blob handle may be stale; read a fresh one from storage once before giving up.
          const fresh = photoId ? await db.photos.get(photoId) : undefined
          const blob = fresh ? fresh.edited ?? fresh.working : undefined
          if (!blob) throw first
          bmp = await createImageBitmap(blob)
        }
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
        if (!cancelled) setError(DAMAGED_PHOTO_MESSAGE)
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on sourceKey on purpose
  }, [sourceKey])

  const gainsKey = wb && wb.mode !== 'none' && wb.enabled ? wb.gains.join(',') : ''

  useEffect(() => {
    if (!base) return
    let cancelled = false
    ;(async () => {
      let pixels = base.data
      if (gainsKey) {
        const gains = gainsKey.split(',').map(Number) as [number, number, number]
        try {
          pixels = await whiteBalancePixels(base.data.slice(), gains)
        } catch (err) {
          console.error('White balance failed; showing the uncorrected photo', err)
        }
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
