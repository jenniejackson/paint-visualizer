/**
 * Pure zoom/pan math. A view maps image pixels to screen (CSS) pixels:
 *   screen = image * scale + (tx, ty)
 */
export interface View {
  scale: number
  tx: number
  ty: number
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

export function fitScale(img: Size, viewport: Size, padding = FIT_PADDING): number {
  const w = Math.max(1, viewport.width - padding * 2)
  const h = Math.max(1, viewport.height - padding * 2)
  return Math.min(w / img.width, h / img.height)
}

export function scaleLimits(img: Size, viewport: Size): { min: number; max: number } {
  const fit = fitScale(img, viewport)
  return { min: fit, max: Math.max(MAX_ZOOM, fit * MAX_ZOOM) }
}

export function fitView(img: Size, viewport: Size): View {
  const scale = fitScale(img, viewport)
  return {
    scale,
    tx: (viewport.width - img.width * scale) / 2,
    ty: (viewport.height - img.height * scale) / 2,
  }
}

/**
 * Keep the view sensible: scale within limits; on each axis, centre the image
 * if it is smaller than the viewport, otherwise don't let an edge pull inside.
 */
export function clampView(v: View, img: Size, viewport: Size): View {
  const { min, max } = scaleLimits(img, viewport)
  const scale = Math.min(max, Math.max(min, v.scale))
  const axis = (t: number, imgLen: number, vpLen: number) => {
    const len = imgLen * scale
    if (len <= vpLen) return (vpLen - len) / 2
    return Math.min(0, Math.max(vpLen - len, t))
  }
  return { scale, tx: axis(v.tx, img.width, viewport.width), ty: axis(v.ty, img.height, viewport.height) }
}

/** Zoom by `factor` keeping the screen point `at` fixed over the same image point. */
export function zoomAt(v: View, factor: number, at: Point): View {
  const scale = v.scale * factor
  const k = scale / v.scale
  return { scale, tx: at.x - (at.x - v.tx) * k, ty: at.y - (at.y - v.ty) * k }
}

export function panBy(v: View, dx: number, dy: number): View {
  return { ...v, tx: v.tx + dx, ty: v.ty + dy }
}

export function screenToImage(v: View, p: Point): Point {
  return { x: (p.x - v.tx) / v.scale, y: (p.y - v.ty) / v.scale }
}

export function imageToScreen(v: View, p: Point): Point {
  return { x: p.x * v.scale + v.tx, y: p.y * v.scale + v.ty }
}

/** Wheel delta -> zoom factor. Trackpad pinches arrive as ctrl+wheel with small deltas. */
export function wheelFactor(deltaY: number, deltaMode: number, ctrlKey: boolean): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY
  return Math.exp(-px * (ctrlKey ? 0.01 : 0.0015))
}
