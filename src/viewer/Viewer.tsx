/**
 * Zoom/pan photo viewer drawn on a <canvas>.
 *
 * - iPad: one-finger drag pans, two-finger pinch zooms and pans, double-tap
 *   toggles fit / zoomed in.
 * - Desktop: drag pans, scroll wheel or trackpad pinch zooms at the pointer,
 *   double-click toggles, keyboard + / - / 0.
 * - `onTap` (if given) receives taps in image coordinates; double-tap zoom is
 *   disabled then so every tap counts (used for white-balance sampling).
 * - `drawOverlay` draws on top in image coordinates (masks later).
 */
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { clampView, fitView, imageToScreen, panBy, screenToImage, wheelFactor, zoomAt, type Point, type Size, type View } from './transform'

export interface ViewerHandle {
  zoomIn(): void
  zoomOut(): void
  fit(): void
}

export interface ViewerProps {
  source: CanvasImageSource | null
  imageSize: Size | null
  onTap?: (p: Point) => void
  drawOverlay?: (ctx: CanvasRenderingContext2D, view: View, toScreen: (p: Point) => Point) => void
  /** Bump to force a redraw when `source` pixels change in place. */
  version?: number
  cursor?: string
  label: string
  ref?: Ref<ViewerHandle>
}

const TAP_SLOP = 8 // px
const TAP_MS = 400
const DOUBLE_TAP_MS = 300

export function Viewer({ source, imageSize, onTap, drawOverlay, version, cursor, label, ref }: ViewerProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 })
  const [view, setView] = useState<View | null>(null)
  const viewRef = useRef<View | null>(null)
  useEffect(() => {
    viewRef.current = view
  }, [view])

  // Track container size.
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setViewport({ width: Math.round(width), height: Math.round(height) })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Fit when a new image arrives; re-clamp on viewport resize (e.g. iPad rotation).
  const imgKey = imageSize ? `${imageSize.width}x${imageSize.height}` : ''
  const lastImgKey = useRef('')
  useEffect(() => {
    if (!imageSize || viewport.width === 0) return
    if (lastImgKey.current !== imgKey || !viewRef.current) {
      lastImgKey.current = imgKey
      setView(fitView(imageSize, viewport))
    } else {
      setView((v) => (v ? clampView(v, imageSize, viewport) : v))
    }
  }, [imgKey, imageSize, viewport])

  const update = useCallback(
    (fn: (v: View) => View) => {
      if (!imageSize) return
      setView((v) => (v ? clampView(fn(v), imageSize, viewport) : v))
    },
    [imageSize, viewport],
  )

  const center = useCallback(() => ({ x: viewport.width / 2, y: viewport.height / 2 }), [viewport])

  const toggleZoom = useCallback(
    (at: Point) => {
      if (!imageSize) return
      const fit = fitView(imageSize, viewport)
      update((v) => (v.scale > fit.scale * 1.05 ? fit : zoomAt(v, Math.max(2, 1 / v.scale), at)))
    },
    [imageSize, viewport, update],
  )

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => update((v) => zoomAt(v, 1.5, center())),
      zoomOut: () => update((v) => zoomAt(v, 1 / 1.5, center())),
      fit: () => imageSize && setView(fitView(imageSize, viewport)),
    }),
    [update, center, imageSize, viewport],
  )

  // Draw.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || viewport.width === 0) return
    const dpr = window.devicePixelRatio || 1
    const w = Math.round(viewport.width * dpr), h = Math.round(viewport.height * dpr)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const frame = requestAnimationFrame(() => {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, w, h)
      if (!source || !imageSize || !view) return
      ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * view.tx, dpr * view.ty)
      // Smooth when shrinking; show crisp pixels when zoomed far in.
      ctx.imageSmoothingEnabled = view.scale < 3
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(source, 0, 0)
      if (drawOverlay) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        drawOverlay(ctx, view, (p) => imageToScreen(view, p))
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [source, imageSize, view, viewport, drawOverlay, version])

  // Pointer gestures.
  const pointers = useRef(new Map<number, Point>())
  const gesture = useRef<{ start: Point; t: number; moved: boolean; multi: boolean } | null>(null)
  const lastTap = useRef<{ t: number; p: Point } | null>(null)

  const localPoint = (e: { clientX: number; clientY: number }): Point => {
    const r = canvasRef.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    canvasRef.current?.setPointerCapture(e.pointerId)
    const p = localPoint(e)
    pointers.current.set(e.pointerId, p)
    if (pointers.current.size === 1) gesture.current = { start: p, t: performance.now(), moved: false, multi: false }
    else if (gesture.current) gesture.current.multi = true
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId)
    if (!prev) return
    const p = localPoint(e)
    const ptrs = pointers.current
    if (ptrs.size === 1) {
      const g = gesture.current
      if (g && !g.moved && Math.hypot(p.x - g.start.x, p.y - g.start.y) > TAP_SLOP) g.moved = true
      if (g?.moved) update((v) => panBy(v, p.x - prev.x, p.y - prev.y))
      ptrs.set(e.pointerId, p)
    } else if (ptrs.size >= 2) {
      const [a, b] = [...ptrs.entries()].slice(0, 2)
      const other = a[0] === e.pointerId ? b[1] : a[1]
      const prevMid = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 }
      const nextMid = { x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 }
      const prevDist = Math.hypot(prev.x - other.x, prev.y - other.y)
      const nextDist = Math.hypot(p.x - other.x, p.y - other.y)
      const factor = prevDist > 0 ? nextDist / prevDist : 1
      update((v) => panBy(zoomAt(v, factor, prevMid), nextMid.x - prevMid.x, nextMid.y - prevMid.y))
      ptrs.set(e.pointerId, p)
    }
  }

  const onPointerUp = (e: React.PointerEvent) => {
    const had = pointers.current.delete(e.pointerId)
    if (!had) return
    const g = gesture.current
    if (pointers.current.size > 0) return
    gesture.current = null
    if (!g || g.moved || g.multi || performance.now() - g.t > TAP_MS || e.type === 'pointercancel') return
    const p = localPoint(e)
    const v = viewRef.current
    if (onTap) {
      if (v) onTap(screenToImage(v, p))
      return
    }
    const now = performance.now()
    if (lastTap.current && now - lastTap.current.t < DOUBLE_TAP_MS) {
      lastTap.current = null
      toggleZoom(p)
    } else {
      lastTap.current = { t: now, p }
    }
  }

  // Wheel and Safari gesture events need non-passive listeners.
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const at = { x: e.clientX - r.left, y: e.clientY - r.top }
      if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5) {
        update((v) => panBy(v, -e.deltaX, 0)) // horizontal trackpad swipe pans (handy for panoramas)
        return
      }
      update((v) => zoomAt(v, wheelFactor(e.deltaY, e.deltaMode, e.ctrlKey), at))
    }
    const stop = (e: Event) => e.preventDefault()
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('gesturestart', stop)
    el.addEventListener('gesturechange', stop)
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('gesturestart', stop)
      el.removeEventListener('gesturechange', stop)
    }
  }, [update])

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = 60
    switch (e.key) {
      case '+': case '=': update((v) => zoomAt(v, 1.25, center())); break
      case '-': case '_': update((v) => zoomAt(v, 0.8, center())); break
      case '0': if (imageSize) setView(fitView(imageSize, viewport)); break
      case 'ArrowLeft': update((v) => panBy(v, step, 0)); break
      case 'ArrowRight': update((v) => panBy(v, -step, 0)); break
      case 'ArrowUp': update((v) => panBy(v, 0, step)); break
      case 'ArrowDown': update((v) => panBy(v, 0, -step)); break
      default: return
    }
    e.preventDefault()
  }

  return (
    <div ref={wrapRef} className="viewer">
      <canvas
        ref={canvasRef}
        className="viewer-canvas"
        style={{ cursor: cursor ?? 'grab' }}
        tabIndex={0}
        role="img"
        aria-label={label}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => e.preventDefault()}
      />
    </div>
  )
}
