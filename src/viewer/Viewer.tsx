/**
 * Zoom/pan photo viewer drawn on a <canvas>.
 *
 * - iPad: one-finger drag pans, two-finger pinch zooms and pans, a two-finger
 *   twist rotates (snapping to square near quarter turns), double-tap toggles
 *   fit / zoomed in. Rotation only turns the view; edits stay in image pixels.
 * - Desktop: drag pans, scroll wheel or trackpad pinch zooms at the pointer,
 *   double-click toggles, keyboard + / - / 0. Right-drag, middle-drag or
 *   Space-drag always pan, even with a drawing tool.
 * - `onTap` (if given) receives taps in image coordinates; double-tap zoom is
 *   disabled then so every tap counts (white-balance sampling, polygon points).
 * - `handles` (if given) lets a press on a handle (e.g. a shape corner) drag
 *   it; a press that doesn't move still counts as a tap.
 * - `pointerTool` (if given) receives one-pointer drags instead of panning
 *   (brush and eraser). A second finger cancels the stroke and pinches.
 * - Before/after: `beforeSource` + `split` (0..1 of the width) shows the
 *   photo without paint left of the divider.
 * - `drawImageSpace` draws extra layers in image coordinates (the live brush
 *   preview); `drawOverlay` draws on top in screen coordinates.
 */
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { clampView, fitScale, fitView, FIT_PADDING, imageToScreen, normalizeAngle, panBy, rotateAt, screenToImage, snapRotation, wheelFactor, zoomAt, type Point, type Size, type View } from './transform'

export interface ViewerHandle {
  zoomIn(): void
  zoomOut(): void
  /** Show the whole photo, upright. */
  fit(): void
  /** Turn a quarter turn clockwise (or anticlockwise with -1) and show the whole photo. */
  rotate90(dir?: 1 | -1): void
  /** Repaint now (for changes made outside React, e.g. while brushing). */
  redraw(): void
}

export interface PointerInfo {
  pointerType: string
  pressure: number
  /** Current zoom: screen px per image px. */
  scale: number
}

export interface PointerTool {
  /** Whether a drag with this kind of pointer should draw (otherwise it pans). */
  accepts(pointerType: string): boolean
  down(p: Point, info: PointerInfo): void
  move(p: Point, info: PointerInfo): void
  up(): void
  cancel(): void
}

/** Draggable points drawn on the photo, such as shape corners. */
export interface HandleDrag {
  /** Index of the handle under image point `p` (`scale` = screen px per image px), or -1. */
  hit(p: Point, scale: number): number
  move(index: number, p: Point, scale: number): void
  end(index: number, moved: boolean): void
}

export interface ViewerProps {
  source: CanvasImageSource | null
  imageSize: Size | null
  onTap?: (p: Point, scale: number) => void
  /** One-finger double tap (instead of zooming), e.g. switch brush/eraser while using Apple Pencil. */
  onDoubleTap?: () => void
  /** Quick tap with 2 or 3 fingers (undo / redo, like drawing apps). */
  onMultiTap?: (fingers: number) => void
  pointerTool?: PointerTool
  handles?: HandleDrag
  /** Pointer hovering (mouse, or Apple Pencil hover) in image coordinates; null when it leaves. */
  onHover?: (p: Point | null, scale: number) => void
  beforeSource?: CanvasImageSource | null
  /** Before/after divider position as a fraction of the viewer width, or null for no divider. */
  split?: number | null
  drawImageSpace?: (ctx: CanvasRenderingContext2D) => void
  drawOverlay?: (ctx: CanvasRenderingContext2D, view: View, toScreen: (p: Point) => Point) => void
  /** Bump to force a redraw when `source` pixels change in place. */
  version?: number
  cursor?: string
  /** Called with the view's rotation in whole degrees (-179..180) when it changes. */
  onRotationChange?: (degrees: number) => void
  label: string
  ref?: Ref<ViewerHandle>
}

const TAP_SLOP = 8 // px
const TAP_MS = 400
const DOUBLE_TAP_MS = 300
/** A two-finger twist must pass this before the view starts turning, so pinches stay level. */
const TWIST_START = (12 * Math.PI) / 180
const QUARTER = Math.PI / 2

export function Viewer(props: ViewerProps) {
  const { source, imageSize, handles, onTap, onDoubleTap, onMultiTap, pointerTool, onHover, drawOverlay, version, cursor, label, ref, split, beforeSource, onRotationChange } = props
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 })
  const [view, setView] = useState<View | null>(null)
  const viewRef = useRef<View | null>(null)
  useEffect(() => {
    viewRef.current = view
  }, [view])
  const degrees = view ? Math.round((normalizeAngle(view.rot ?? 0) * 180) / Math.PI) : 0
  const onRotationRef = useRef(onRotationChange)
  onRotationRef.current = onRotationChange
  useEffect(() => {
    onRotationRef.current?.(degrees === -180 ? 180 : degrees)
  }, [degrees])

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
  const lastFit = useRef<number | null>(null)
  useEffect(() => {
    if (!imageSize || viewport.width === 0) return
    const rot = viewRef.current?.rot ?? 0
    const wasFitted = lastFit.current !== null && viewRef.current !== null && Math.abs(viewRef.current.scale / lastFit.current - 1) < 0.01
    const newPhoto = lastImgKey.current !== imgKey || !viewRef.current
    lastFit.current = fitScale(imageSize, viewport, FIT_PADDING, newPhoto ? 0 : rot)
    if (newPhoto || wasFitted) {
      // New photo (upright), or the whole photo was showing: keep showing all of it (e.g. when a panel opens).
      lastImgKey.current = imgKey
      setView(fitView(imageSize, viewport, newPhoto ? 0 : rot))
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

  /** Fit the whole photo at rotation `rot`, remembering that scale as "fitted". */
  const fitAt = useCallback(
    (rot: number) => {
      if (!imageSize) return
      const v = fitView(imageSize, viewport, rot)
      lastFit.current = v.scale
      setView(v)
    },
    [imageSize, viewport],
  )
  const quarter = (rot: number) => Math.round(rot / QUARTER) * QUARTER

  const toggleZoom = useCallback(
    (at: Point) => {
      if (!imageSize) return
      const rot = viewRef.current?.rot ?? 0
      const fit = fitView(imageSize, viewport, rot)
      update((v) => (v.scale > fit.scale * 1.05 ? fit : zoomAt(v, Math.max(2, 1 / v.scale), at)))
    },
    [imageSize, viewport, update],
  )

  // Draw. The latest props live in a ref so `redraw()` can repaint without a React render.
  const latest = useRef(props)
  latest.current = props
  const frame = useRef(0)
  const paint = useCallback(() => {
    frame.current = 0
    const canvas = canvasRef.current
    const v = viewRef.current
    const { source, imageSize, drawImageSpace, drawOverlay, split, beforeSource } = latest.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    const w = canvas.width, h = canvas.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, w, h)
    if (!source || !imageSize || !v) return
    const toImage = () => {
      const k = dpr * v.scale, r = v.rot ?? 0
      const c = Math.cos(r) * k, sn = Math.sin(r) * k
      ctx.setTransform(c, sn, -sn, c, dpr * v.tx, dpr * v.ty)
      // Smooth when shrinking; show crisp pixels when zoomed far in.
      ctx.imageSmoothingEnabled = v.scale < 3
      ctx.imageSmoothingQuality = 'high'
    }
    toImage()
    // A soft shadow under the photo so it lifts off the background. Stacked
    // translucent rectangles rather than a canvas blur: cheap enough to redraw
    // on every brush stroke on the iPad.
    for (const [grow, alpha] of [[10, 0.05], [6, 0.07], [3, 0.1]] as const) {
      const g = grow / v.scale, dy = 3 / v.scale
      ctx.fillStyle = `rgba(0,0,0,${alpha})`
      ctx.fillRect(-g, -g + dy, imageSize.width + 2 * g, imageSize.height + 2 * g)
    }
    const splitX = split != null && beforeSource ? Math.round(split * w) : null
    if (splitX !== null && beforeSource) {
      ctx.drawImage(beforeSource, 0, 0)
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.beginPath()
      ctx.rect(splitX, 0, w - splitX, h)
      ctx.clip()
      toImage()
    }
    ctx.drawImage(source, 0, 0)
    drawImageSpace?.(ctx)
    if (splitX !== null) ctx.restore()
    if (drawOverlay) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      drawOverlay(ctx, v, (p) => imageToScreen(v, p))
    }
  }, [])
  const redraw = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(paint)
  }, [paint])

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => update((v) => zoomAt(v, 1.5, center())),
      zoomOut: () => update((v) => zoomAt(v, 1 / 1.5, center())),
      fit: () => fitAt(0),
      rotate90: (dir = 1) => fitAt(normalizeAngle(quarter(viewRef.current?.rot ?? 0) + dir * QUARTER)),
      redraw,
    }),
    [update, center, fitAt, redraw],
  )

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || viewport.width === 0) return
    const dpr = window.devicePixelRatio || 1
    const w = Math.round(viewport.width * dpr), h = Math.round(viewport.height * dpr)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    viewRef.current = view
    redraw()
  }, [source, imageSize, view, viewport, drawOverlay, version, split, beforeSource, redraw])
  useEffect(() => () => {
    cancelAnimationFrame(frame.current)
    frame.current = 0 // so a later redraw() isn't skipped (React dev mode re-runs effects)
  }, [])

  // Pointer gestures.
  const pointers = useRef(new Map<number, Point>())
  const gesture = useRef<{
    start: Point; t: number; moved: boolean; multi: boolean; tool: boolean; panOnly: boolean
    /** Where each pointer went down, and the most touch pointers down at once (for 2- and 3-finger taps). */
    starts: Map<number, Point>; fingers: number; onlyTouch: boolean
    /** Two-finger twist so far (radians), and whether it has passed TWIST_START and is turning the view. */
    twist: number; rotating: boolean
    /** Handle being dragged, or -1. */
    handle: number
  } | null>(null)
  const lastTap = useRef<{ t: number; p: Point } | null>(null)
  const spaceDown = useRef(false)

  useEffect(() => {
    const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName))
    const down = (e: KeyboardEvent) => { if (e.code === 'Space' && !isTyping(e.target)) { spaceDown.current = true; if (e.target === canvasRef.current || e.target === document.body) e.preventDefault() } }
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') spaceDown.current = false }
    const blur = () => { spaceDown.current = false }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [])

  const localPoint = (e: { clientX: number; clientY: number }): Point => {
    const r = canvasRef.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const info = (e: { pointerType: string; pressure: number }): PointerInfo => ({ pointerType: e.pointerType, pressure: e.pressure, scale: viewRef.current?.scale ?? 1 })
  const toImage = (p: Point) => (viewRef.current ? screenToImage(viewRef.current, p) : p)

  const onPointerDown = (e: React.PointerEvent) => {
    const panButton = e.pointerType === 'mouse' && (e.button === 1 || e.button === 2)
    if (e.pointerType === 'mouse' && e.button !== 0 && !panButton) return
    try { canvasRef.current?.setPointerCapture(e.pointerId) } catch { /* pointer already gone */ }
    const p = localPoint(e)
    pointers.current.set(e.pointerId, p)
    if (pointers.current.size === 1) {
      const panOnly = panButton || spaceDown.current
      const handle = !panOnly && handles ? handles.hit(toImage(p), viewRef.current?.scale ?? 1) : -1
      const tool = handle < 0 && !panOnly && !!pointerTool && pointerTool.accepts(e.pointerType)
      gesture.current = {
        start: p, t: performance.now(), moved: false, multi: false, tool, panOnly,
        starts: new Map([[e.pointerId, p]]), fingers: e.pointerType === 'touch' ? 1 : 0, onlyTouch: e.pointerType === 'touch',
        twist: 0, rotating: false, handle,
      }
      if (tool) {
        onHover?.(null, viewRef.current?.scale ?? 1)
        pointerTool!.down(toImage(p), info(e))
      }
    } else if (gesture.current) {
      // A second finger: this is a pinch, not a stroke or a handle drag.
      if (gesture.current.handle >= 0) {
        handles?.end(gesture.current.handle, gesture.current.moved)
        gesture.current.handle = -1
      }
      if (gesture.current.tool) {
        gesture.current.tool = false
        pointerTool?.cancel()
      }
      gesture.current.multi = true
      gesture.current.starts.set(e.pointerId, p)
      if (e.pointerType !== 'touch') gesture.current.onlyTouch = false
      gesture.current.fingers = Math.max(gesture.current.fingers, pointers.current.size)
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId)
    if (!prev) {
      if (onHover && (e.pointerType === 'mouse' || e.pointerType === 'pen')) onHover(toImage(localPoint(e)), viewRef.current?.scale ?? 1)
      return
    }
    const p = localPoint(e)
    const ptrs = pointers.current
    const g = gesture.current
    if (ptrs.size === 1 && g && g.handle >= 0) {
      if (!g.moved && Math.hypot(p.x - g.start.x, p.y - g.start.y) > TAP_SLOP / 2) g.moved = true
      if (g.moved) handles?.move(g.handle, toImage(p), viewRef.current?.scale ?? 1)
      ptrs.set(e.pointerId, p)
      return
    }
    if (ptrs.size === 1 && g?.tool) {
      if (!g.moved && Math.hypot(p.x - g.start.x, p.y - g.start.y) > TAP_SLOP) g.moved = true
      // Apple Pencil reports points at 240 Hz; use them all for smooth strokes.
      const native = e.nativeEvent as PointerEvent
      const events = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : []
      for (const ce of events.length ? events : [native]) pointerTool?.move(toImage(localPoint(ce)), info(ce))
      ptrs.set(e.pointerId, p)
      return
    }
    if (ptrs.size === 1) {
      if (g && !g.moved && Math.hypot(p.x - g.start.x, p.y - g.start.y) > TAP_SLOP) g.moved = true
      if (g?.moved) update((v) => panBy(v, p.x - prev.x, p.y - prev.y))
      ptrs.set(e.pointerId, p)
    } else if (ptrs.size >= 2) {
      const st = g?.starts.get(e.pointerId)
      if (g && st && !g.moved && Math.hypot(p.x - st.x, p.y - st.y) > TAP_SLOP * 1.5) g.moved = true
      const [a, b] = [...ptrs.entries()].slice(0, 2)
      const other = a[0] === e.pointerId ? b[1] : a[1]
      const prevMid = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 }
      const nextMid = { x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 }
      const prevDist = Math.hypot(prev.x - other.x, prev.y - other.y)
      const nextDist = Math.hypot(p.x - other.x, p.y - other.y)
      const factor = prevDist > 0 ? nextDist / prevDist : 1
      let turn = 0
      if (g && prevDist > 20 && nextDist > 20) {
        const d = normalizeAngle(Math.atan2(p.y - other.y, p.x - other.x) - Math.atan2(prev.y - other.y, prev.x - other.x))
        g.twist += d
        if (g.rotating) turn = d
        else if (Math.abs(g.twist) > TWIST_START) { g.rotating = true; turn = g.twist }
      }
      update((v) => {
        const z = panBy(zoomAt(v, factor, prevMid), nextMid.x - prevMid.x, nextMid.y - prevMid.y)
        return turn ? rotateAt(z, turn, nextMid) : z
      })
      ptrs.set(e.pointerId, p)
    }
  }

  const onPointerUp = (e: React.PointerEvent) => {
    const had = pointers.current.delete(e.pointerId)
    if (!had) return
    const g = gesture.current
    if (pointers.current.size > 0) return
    gesture.current = null
    if (g && g.handle >= 0) {
      handles?.end(g.handle, g.moved)
      if (g.moved) return // otherwise it was a tap on the handle: handled below
    }
    if (g?.rotating) {
      // Settle a twist that ended close to square onto the quarter turn.
      update((v) => {
        const r = v.rot ?? 0, snapped = snapRotation(r)
        return snapped === r ? v : rotateAt(v, snapped - r, center())
      })
    }
    if (g?.tool) {
      if (e.type === 'pointercancel') pointerTool?.cancel()
      else pointerTool?.up()
      return
    }
    if (g && g.multi && onMultiTap && g.onlyTouch && !g.moved && (g.fingers === 2 || g.fingers === 3)
      && performance.now() - g.t < TAP_MS && e.type !== 'pointercancel') {
      onMultiTap(g.fingers)
      return
    }
    if (!g || g.moved || g.multi || g.panOnly || performance.now() - g.t > TAP_MS || e.type === 'pointercancel') return
    const p = localPoint(e)
    const v = viewRef.current
    if (onTap) {
      if (v) onTap(screenToImage(v, p), v.scale)
      return
    }
    const now = performance.now()
    if (lastTap.current && now - lastTap.current.t < DOUBLE_TAP_MS) {
      lastTap.current = null
      if (onDoubleTap && e.pointerType === 'touch') onDoubleTap()
      else toggleZoom(p)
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
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const step = 60
    switch (e.key) {
      case '+': case '=': update((v) => zoomAt(v, 1.25, center())); break
      case '-': case '_': update((v) => zoomAt(v, 0.8, center())); break
      case '0': fitAt(0); break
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
        onPointerLeave={(e) => { if (!pointers.current.has(e.pointerId)) onHover?.(null, viewRef.current?.scale ?? 1) }}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => e.preventDefault()}
      />
    </div>
  )
}
