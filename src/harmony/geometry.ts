/** Even-odd rule point-in-polygon test. */
export function pointInPolygon(x: number, y: number, poly: { x: number; y: number }[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j]
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** Bounding box of points, clamped to an image. */
export function boundsOf(poly: { x: number; y: number }[], width: number, height: number): { x: number; y: number; w: number; h: number } {
  if (poly.length < 3) return { x: 0, y: 0, w: width, h: height }
  const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y)
  const x = Math.max(0, Math.floor(Math.min(...xs))), y = Math.max(0, Math.floor(Math.min(...ys)))
  return { x, y, w: Math.max(1, Math.min(width, Math.ceil(Math.max(...xs))) - x), h: Math.max(1, Math.min(height, Math.ceil(Math.max(...ys))) - y) }
}
