/**
 * Pure zoom/pan/rotate math. A view maps image pixels to screen (CSS) pixels:
 *   screen = R(rot) * image * scale + (tx, ty)
 * Rotation only changes how the photo is shown; masks and edits stay in image
 * pixels, so they always line up.
 */
export interface View {
  scale: number
  tx: number
  ty: number
  /** Clockwise rotation in radians (0 when missing). */
  rot?: number
}
export interface Size {
  width: number
  height: number
}
export interface Point {
  x: number
  y: number
}

/** Free space kept around the image when fitted (CSS px). */
export const FIT_PADDING = 12
export const MAX_ZOOM = 8 // relative to 1 image pixel = 1 CSS pixel, or fit if larger

/** Size of the image's bounding box when turned by `rot` (at scale 1). */
export function rotatedSize(img: Size, rot = 0): Size {
  const c = Math.abs(Math.cos(rot)), si = Math.abs(Math.sin(rot))
  return { width: img.width * c + img.height * si, height: img.width * si + img.height * c }
}

export function fitScale(img: Size, viewport: Size, padding = FIT_PADDING, rot = 0): number {
  const w = Math.max(1, viewport.width - padding * 2)
  const h = Math.max(1, viewport.height - padding * 2)
  const r = rotatedSize(img, rot)
  return Math.min(w / r.width, h / r.height)
}

export function scaleLimits(img: Size, viewport: Size, rot = 0): { min: number; max: number } {
  const fit0 = fitScale(img, viewport)
  // Let the zoom go out far enough to see the whole photo at any angle.
  const min = Math.min(fit0, fitScale(img, viewport, FIT_PADDING, rot))
  return { min, max: Math.max(MAX_ZOOM, fit0 * MAX_ZOOM) }
}

/** Centre the whole image in the viewport at rotation `rot`. */
export function fitView(img: Size, viewport: Size, rot = 0): View {
  const scale = fitScale(img, viewport, FIT_PADDING, rot)
  return centred({ scale, tx: 0, ty: 0, rot }, img, viewport)
}

function centred(v: View, img: Size, viewport: Size): View {
  const c = imageToScreen({ ...v, tx: 0, ty: 0 }, { x: img.width / 2, y: img.height / 2 })
  return { ...v, tx: viewport.width / 2 - c.x, ty: viewport.height / 2 - c.y }
}

/** Screen-space bounding box of the image. */
export function screenBounds(v: View, img: Size): { x0: number; y0: number; x1: number; y1: number } {
  const pts = [[0, 0], [img.width, 0], [0, img.height], [img.width, img.height]].map(([x, y]) => imageToScreen(v, { x, y }))
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y)
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }
}

/**
 * Keep the view sensible: scale within limits; on each axis, centre the image
 * if it is smaller than the viewport, otherwise don't let an edge pull inside.
 */
export function clampView(v: View, img: Size, viewport: Size): View {
  const { min, max } = scaleLimits(img, viewport, v.rot ?? 0)
  const scale = Math.min(max, Math.max(min, v.scale))
  // Rescale about the viewport centre so the clamp doesn't jump the view.
  const at = { x: viewport.width / 2, y: viewport.height / 2 }
  const s = scale === v.scale ? v : zoomAt(v, scale / v.scale, at)
  const b = screenBounds(s, img)
  const axis = (lo: number, hi: number, vpLen: number) => {
    const len = hi - lo
    if (len <= vpLen) return (vpLen - len) / 2 - lo
    if (lo > 0) return -lo
    if (hi < vpLen) return vpLen - hi
    return 0
  }
  return { ...s, scale, tx: s.tx + axis(b.x0, b.x1, viewport.width), ty: s.ty + axis(b.y0, b.y1, viewport.height) }
}

/** Zoom by `factor` keeping the screen point `at` fixed over the same image point. */
export function zoomAt(v: View, factor: number, at: Point): View {
  const k = factor
  return { ...v, scale: v.scale * k, tx: at.x - (at.x - v.tx) * k, ty: at.y - (at.y - v.ty) * k }
}

/** Turn by `angle` radians (clockwise) about the screen point `at`. */
export function rotateAt(v: View, angle: number, at: Point): View {
  const c = Math.cos(angle), s = Math.sin(angle)
  const dx = v.tx - at.x, dy = v.ty - at.y
  return { ...v, rot: (v.rot ?? 0) + angle, tx: at.x + dx * c - dy * s, ty: at.y + dx * s + dy * c }
}

export function panBy(v: View, dx: number, dy: number): View {
  return { ...v, tx: v.tx + dx, ty: v.ty + dy }
}

export function screenToImage(v: View, p: Point): Point {
  const r = v.rot ?? 0
  const c = Math.cos(r), s = Math.sin(r)
  const x = (p.x - v.tx) / v.scale, y = (p.y - v.ty) / v.scale
  return { x: x * c + y * s, y: -x * s + y * c }
}

export function imageToScreen(v: View, p: Point): Point {
  const r = v.rot ?? 0
  const c = Math.cos(r), s = Math.sin(r)
  return { x: (p.x * c - p.y * s) * v.scale + v.tx, y: (p.x * s + p.y * c) * v.scale + v.ty }
}

/** Rotation normalised to (-180°, 180°]. */
export function normalizeAngle(rot: number): number {
  const t = Math.PI * 2
  let a = ((rot % t) + t) % t
  if (a > Math.PI) a -= t
  return a
}

/** Snap to the nearest quarter turn when within `tolerance` radians of it. */
export function snapRotation(rot: number, tolerance = (8 * Math.PI) / 180): number {
  const q = Math.round(rot / (Math.PI / 2)) * (Math.PI / 2)
  return Math.abs(rot - q) <= tolerance ? q : rot
}

/** Wheel delta -> zoom factor. Trackpad pinches arrive as ctrl+wheel with small deltas. */
export function wheelFactor(deltaY: number, deltaMode: number, ctrlKey: boolean): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY
  return Math.exp(-px * (ctrlKey ? 0.01 : 0.0015))
}
