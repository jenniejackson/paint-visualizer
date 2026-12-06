/**
 * Two to four pictures of the same photo side by side (or in a grid), with
 * zoom and pan synced: pinch or drag in any one and they all follow.
 * Double-tap (or the Fit button) shows the whole photo again.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { bestColumns } from './grid'

export interface Pane {
  key: string
  title: string
  image: HTMLCanvasElement | null
  /** Small line under the title (e.g. the wall color). */
  subtitle?: string
}

interface View {
  /** Zoom relative to "fit" (1 = whole photo). */
  zoom: number
  /** Image point (0..1) shown at the pane's centre. */
  u: number
  v: number
}

const MAX_ZOOM = 8

export function SyncedPanes({ panes, aspect, resetKey }: { panes: Pane[]; aspect: number; resetKey: number }) {
  const view = useRef<View>({ zoom: 1, u: 0.5, v: 0.5 })
  const box = useRef<HTMLDivElement>(null)
  const [cols, setCols] = useState(0)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => setCols(bestColumns(panes.length, el.clientWidth, el.clientHeight, aspect || 4 / 3))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [panes.length, aspect])
  const canvases = useRef<(HTMLCanvasElement | null)[]>([])
  const frame = useRef(0)
  const panesRef = useRef(panes)
  panesRef.current = panes

  const draw = useCallback(() => {
    frame.current = 0
    const v = view.current
    panesRef.current.forEach((p, i) => {
      const c = canvases.current[i]
      if (!c) return
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr)
      if (!w || !h) return
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
      const ctx = c.getContext('2d')!
      ctx.clearRect(0, 0, w, h)
      const img = p.image
      if (!img || !img.width) return
      const fit = Math.min(w / img.width, h / img.height)
      const s = fit * v.zoom
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img, w / 2 - v.u * img.width * s, h / 2 - v.v * img.height * s, img.width * s, img.height * s)
    })
  }, [])
  const redraw = useCallback(() => { if (!frame.current) frame.current = requestAnimationFrame(draw) }, [draw])

  useEffect(() => { redraw() }, [panes, redraw])
  useEffect(() => { view.current = { zoom: 1, u: 0.5, v: 0.5 }; redraw() }, [resetKey, redraw])
  useEffect(() => {
    const ro = new ResizeObserver(redraw)
    for (const c of canvases.current) if (c) ro.observe(c)
    return () => { ro.disconnect(); cancelAnimationFrame(frame.current); frame.current = 0 }
  }, [panes.length, redraw])

  /** Keep the photo from being dragged out of view. */
  const clamp = (v: View) => {
    v.zoom = Math.min(MAX_ZOOM, Math.max(1, v.zoom))
    const half = 0.5 / v.zoom
    v.u = Math.min(1 - half, Math.max(half, v.u))
    v.v = Math.min(1 - half, Math.max(half, v.v))
    if (v.zoom === 1) { v.u = 0.5; v.v = 0.5 }
  }

  // Pointer gestures (shared by every pane).
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<{ dist: number; zoom: number; cx: number; cy: number } | null>(null)
  const lastTap = useRef(0)

  /** Image size on screen (CSS px) for the pane under the pointer. */
  const scaleOf = (el: HTMLCanvasElement) => {
    const img = panesRef.current.find((p) => p.image)?.image
    if (!img) return 1
    return Math.min(el.clientWidth / img.width, el.clientHeight / img.height) * view.current.zoom
  }
  const imgSize = () => {
    const img = panesRef.current.find((p) => p.image)?.image
    return img ? { w: img.width, h: img.height } : { w: 1, h: 1 }
  }

  /** Zoom by `k` keeping the pane point (px, py), relative to its centre, still. */
  const zoomAt = (el: HTMLCanvasElement, k: number, px: number, py: number) => {
    const v = view.current
    const { w, h } = imgSize()
    const s0 = scaleOf(el)
    const iu = v.u + px / (s0 * w), iv = v.v + py / (s0 * h)
    v.zoom = Math.min(MAX_ZOOM, Math.max(1, v.zoom * k))
    const s1 = scaleOf(el)
    v.u = iu - px / (s1 * w)
    v.v = iv - py / (s1 * h)
    clamp(v)
    redraw()
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      gesture.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: view.current.zoom, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }
    } else if (pointers.current.size === 1) {
      const now = performance.now()
      if (now - lastTap.current < 300) {
        // Double-tap: zoom in there, or back out to the whole photo.
        lastTap.current = 0
        if (view.current.zoom > 1) {
          view.current = { zoom: 1, u: 0.5, v: 0.5 }
          redraw()
        } else {
          const r = e.currentTarget.getBoundingClientRect()
          zoomAt(e.currentTarget, 2.5, e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2)
        }
      } else lastTap.current = now
    }
  }
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const prev = pointers.current.get(e.pointerId)
    if (!prev) return
    const el = e.currentTarget
    const next = { x: e.clientX, y: e.clientY }
    pointers.current.set(e.pointerId, next)
    const v = view.current
    const { w, h } = imgSize()
    if (pointers.current.size >= 2 && gesture.current) {
      const [a, b] = [...pointers.current.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2
      const g = gesture.current
      const r = el.getBoundingClientRect()
      zoomAt(el, (g.zoom * dist) / Math.max(1, g.dist) / v.zoom, cx - r.left - r.width / 2, cy - r.top - r.height / 2)
      const s = scaleOf(el)
      v.u -= (cx - g.cx) / (s * w)
      v.v -= (cy - g.cy) / (s * h)
      g.cx = cx
      g.cy = cy
      clamp(v)
      redraw()
      return
    }
    if (v.zoom <= 1) return
    const s = scaleOf(el)
    v.u -= (next.x - prev.x) / (s * w)
    v.v -= (next.y - prev.y) / (s * h)
    clamp(v)
    redraw()
  }
  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) gesture.current = null
  }
  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    zoomAt(e.currentTarget, Math.exp(-e.deltaY * 0.0025), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2)
  }

  return (
    <div
      ref={box}
      className={`synced-panes panes-${panes.length}`}
      style={{
        ['--aspect' as string]: String(aspect),
        ...(cols ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${Math.ceil(panes.length / cols)}, minmax(0, 1fr))` } : {}),
      }}
    >
      {panes.map((p, i) => (
        <figure key={p.key} className="synced-pane">
          <canvas
            ref={(el) => { canvases.current[i] = el }}
            className="synced-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onWheel={onWheel}
            role="img"
            aria-label={`${p.title}${p.subtitle ? `: ${p.subtitle}` : ''}`}
          />
          {!p.image && <div className="synced-loading" role="status">Painting…</div>}
          <figcaption>
            <strong>{p.title}</strong>
            {p.subtitle && <span>{p.subtitle}</span>}
          </figcaption>
        </figure>
      ))}
    </div>
  )
}
