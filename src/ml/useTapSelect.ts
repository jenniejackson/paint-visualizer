/**
 * Tap-to-select with Segment Anything, independent of what the selection is
 * for (painting a surface now, removing clutter later).
 *
 * Tap to add a point that's part of the thing (+) or not part of it (−); the
 * mask preview updates after each tap. The photo is prepared (image
 * embeddings computed) once, the first time selecting is turned on.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { decodeSelect, prepareSelect } from './client'
import type { SelectPoint } from './protocol'

export type SelectState = 'off' | 'preparing' | 'ready' | 'working' | 'error'

export interface TapSelect {
  state: SelectState
  error: string | null
  points: SelectPoint[]
  /** Current selection at full photo size (0..255), or null. */
  mask: Uint8Array | null
  addPoint: (p: { x: number; y: number }, positive: boolean) => void
  undoPoint: () => void
  clear: () => void
}

export function useTapSelect(opts: {
  /** Changes whenever the photo's pixels change (e.g. a different photo or white balance). */
  key: string | null
  source: CanvasImageSource | null
  width: number
  height: number
  active: boolean
}): TapSelect {
  const { key, source, width, height, active } = opts
  const [state, setState] = useState<SelectState>('off')
  const [error, setError] = useState<string | null>(null)
  const [points, setPoints] = useState<SelectPoint[]>([])
  const [mask, setMask] = useState<Uint8Array | null>(null)
  const prepared = useRef<string | null>(null)
  const preparing = useRef<Promise<void> | null>(null)
  const latest = useRef<SelectPoint[]>([])

  // Prepare the photo when selecting is turned on.
  useEffect(() => {
    if (!active || !key || !source || !width) return
    if (prepared.current === key) { setState('ready'); return }
    let cancelled = false
    setState('preparing')
    setError(null)
    const p = prepareSelect(key, source, width, height)
    preparing.current = p
    p.then(() => {
      prepared.current = key
      if (!cancelled) setState('ready')
    }).catch((err: unknown) => {
      console.error(err)
      if (cancelled) return
      setState('error')
      setError(err instanceof Error && /fetch|network|load/i.test(err.message)
        ? "Select needs to download its model once. Check the internet connection, then try again."
        : "Select couldn't start on this device. The brush and Shape tools still work.")
    })
    return () => { cancelled = true }
  }, [active, key, source, width, height])

  // Forget points when the photo changes.
  useEffect(() => {
    latest.current = []
    setPoints([])
    setMask(null)
  }, [key])

  // Decode the latest points; if taps come faster than decoding, only the newest set runs next.
  const running = useRef(false)
  const run = useCallback(async () => {
    if (running.current || !key) return
    running.current = true
    try {
      while (true) {
        // Wait for the photo to be ready *before* reading the taps: taps made meanwhile must count.
        if (preparing.current) await preparing.current
        const pts = latest.current
        if (!pts.length) { setMask(null); break }
        setState('working')
        const r = await decodeSelect(key, pts)
        if (latest.current === pts) { setMask(r.mask); break }
      }
      setState('ready')
    } catch (err) {
      console.error(err)
      setState('error')
      setError("That tap couldn't be selected. Try tapping again a little further inside.")
    } finally {
      running.current = false
    }
  }, [key])

  const update = useCallback((pts: SelectPoint[]) => {
    latest.current = pts
    setPoints(pts)
    void run()
  }, [run])

  const addPoint = useCallback((p: { x: number; y: number }, positive: boolean) => {
    if (p.x < 0 || p.y < 0 || p.x >= width || p.y >= height) return
    update([...latest.current, { x: p.x, y: p.y, positive }])
  }, [update, width, height])
  const undoPoint = useCallback(() => update(latest.current.slice(0, -1)), [update])
  const clear = useCallback(() => update([]), [update])

  return { state: active ? state : 'off', error, points, mask, addPoint, undoPoint, clear }
}
