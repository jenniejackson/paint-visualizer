/** One PaintController per open photo, fed with the photo's pixels as shown (white balance applied). */
import { useEffect, useReducer, useState } from 'react'
import type { PhotoImage } from '../photo/usePhotoImage'
import { PaintController } from './controller'

export function usePaintController(photoId: string, image: PhotoImage | null): PaintController | null {
  const w = image?.base.width ?? 0, h = image?.base.height ?? 0
  const [controller, setController] = useState<PaintController | null>(null)
  const [, bump] = useReducer((n: number) => n + 1, 0)

  useEffect(() => {
    if (!w || !h) return
    const c = new PaintController(photoId, w, h)
    const unsub = c.subscribe(bump)
    setController(c)
    return () => {
      unsub()
      c.dispose()
      setController(null)
    }
  }, [photoId, w, h])

  // (Re)load pixels whenever the displayed photo changes (e.g. white balance toggled).
  const display = image?.display
  useEffect(() => {
    if (!controller || !display) return
    const ctx = display.getContext('2d', { willReadFrequently: true })
    if (!ctx) return
    const pixels = ctx.getImageData(0, 0, display.width, display.height).data
    controller.load(pixels).catch((err) => {
      console.error(err)
      controller.error = "The paint preview couldn't be set up for this photo."
    })
  }, [controller, display])

  return controller
}
