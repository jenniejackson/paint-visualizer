/**
 * Decode a photo's working copy into pixels, draw any clutter removals over
 * it, and produce the display canvas, with white-balance correction applied
 * (in the worker) when enabled.
 */
import { useEffect, useRef, useState } from 'react'
import type { Cleanup, Photo, WhiteBalance } from '../projects/db'
import type { RGBAImage } from '../color/whiteBalance'
import { whiteBalancePixels } from '../workers/imageClient'
import { db } from '../projects/db'

export interface PhotoImage {
  /** Uncorrected pixels (clutter removed): white-balance sampling reads from these. */
  base: RGBAImage
  /** Uncorrected pixels as the photo was taken (the same object as `base` if nothing was removed). */
  original: RGBAImage
  /** How many clutter removals are drawn in. */
  removals: number
  display: HTMLCanvasElement
  /** The photo as taken, as shown (white balance applied); `display` itself if nothing was removed. */
  originalDisplay: HTMLCanvasElement
  version: number
}

export const DAMAGED_PHOTO_MESSAGE =
  "This photo's saved copy is damaged, so it can't be opened. Please delete it and add it again."

export function usePhotoImage(photo: Photo | undefined, wb: WhiteBalance | undefined, cleanup: Cleanup | null | undefined): { image: PhotoImage | null; error: string | null } {
  const [original, setOriginal] = useState<RGBAImage | null>(null)
  const [base, setBase] = useState<{ pixels: RGBAImage; removals: number } | null>(null)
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
    setOriginal(null)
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
        if (!cancelled) setOriginal({ width: data.width, height: data.height, data: data.data })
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

  // Clutter removals, drawn over the photo in order.
  const cleanupRef = useRef(cleanup)
  cleanupRef.current = cleanup
  const patchesKey = cleanup && original && cleanup.width === original.width && cleanup.height === original.height
    ? cleanup.patches.map((p) => p.id).join(',') : ''
  // `undefined` = still loading the removals: wait, so the uncleaned photo doesn't flash up first.
  const cleanupLoaded = cleanup !== undefined
  useEffect(() => {
    if (!original || !cleanupLoaded) return
    const patches = patchesKey ? cleanupRef.current?.patches ?? [] : []
    if (!patches.length) { setBase({ pixels: original, removals: 0 }); return }
    let cancelled = false
    ;(async () => {
      try {
        const c = document.createElement('canvas')
        c.width = original.width
        c.height = original.height
        const ctx = c.getContext('2d', { willReadFrequently: true })!
        ctx.putImageData(new ImageData(original.data.slice() as Uint8ClampedArray<ArrayBuffer>, original.width, original.height), 0, 0)
        for (const p of patches) {
          const bmp = await createImageBitmap(new Blob([p.png as Uint8Array<ArrayBuffer>], { type: 'image/png' }))
          ctx.drawImage(bmp, p.x, p.y)
          bmp.close()
        }
        const data = ctx.getImageData(0, 0, c.width, c.height)
        c.width = 0
        if (!cancelled) setBase({ pixels: { width: data.width, height: data.height, data: data.data }, removals: patches.length })
      } catch (err) {
        console.error('Clutter removals could not be drawn; showing the photo as taken', err)
        if (!cancelled) setBase({ pixels: original, removals: 0 })
      }
    })()
    return () => { cancelled = true }
  }, [original, patchesKey, cleanupLoaded])

  const gainsKey = wb && wb.mode !== 'none' && wb.enabled ? wb.gains.join(',') : ''

  useEffect(() => {
    if (!base || !original) return
    const { pixels: basePixels, removals } = base
    let cancelled = false
    const toCanvas = async (src: RGBAImage) => {
      let pixels = src.data
      if (gainsKey) {
        const gains = gainsKey.split(',').map(Number) as [number, number, number]
        try {
          pixels = await whiteBalancePixels(src.data.slice(), gains)
        } catch (err) {
          console.error('White balance failed; showing the uncorrected photo', err)
        }
      }
      const c = document.createElement('canvas')
      c.width = src.width
      c.height = src.height
      c.getContext('2d')!.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, src.width, src.height), 0, 0)
      return c
    }
    ;(async () => {
      const display = await toCanvas(basePixels)
      const originalDisplay = removals ? await toCanvas(original) : display
      if (cancelled) return
      setImage((prev) => ({ base: basePixels, original, removals, display, originalDisplay, version: (prev?.version ?? 0) + 1 }))
    })()
    return () => {
      cancelled = true
    }
  }, [base, original, gainsKey])

  return { image, error }
}
