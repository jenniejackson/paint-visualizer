/** Lighter and darker Behr colours of the same hue: the paint-card strip. */
import type { Catalog, CatalogColor } from './catalog'

/**
 * Neighbouring Behr colours for the "strip": lighter and darker colours of a
 * similar hue and colourfulness, in even lightness steps, like a paint card.
 */
export function stripFor(catalog: Catalog, color: CatalogColor, size = 9, step = 5.5): CatalogColor[] {
  const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))
  const neutral = color.chroma < 6
  const pool = catalog.colors.filter((c) => {
    if (c === color || c.retired) return false
    if (neutral) return c.chroma < 7 && Math.abs(c.chroma - color.chroma) < 2.5 && (color.chroma < 1.5 || hueGap(c.hue, color.hue) < 30)
    return hueGap(c.hue, color.hue) < 8 && Math.abs(c.chroma - color.chroma) < Math.max(5, color.chroma * 0.45)
  })
  /** How far a candidate is from the ideal step at lightness L (hue/chroma drift weighs in). */
  const cost = (c: CatalogColor, L: number) =>
    Math.abs(c.lab.L - L) + 0.3 * Math.abs(c.chroma - color.chroma) + (neutral ? 0 : 0.15 * hueGap(c.hue, color.hue))
  const walk = (dir: 1 | -1) => {
    const out: CatalogColor[] = []
    for (let k = 1; k < size; k++) {
      const L = color.lab.L + dir * k * step
      if (L < 8 || L > 98) break
      let best: CatalogColor | null = null
      for (const c of pool) {
        if (Math.abs(c.lab.L - L) > step / 2 || out.includes(c)) continue
        if (!best || cost(c, L) < cost(best, L)) best = c
      }
      if (best) out.push(best)
    }
    return out
  }
  const lighter = walk(1)
  const darker = walk(-1)
  const half = Math.floor((size - 1) / 2)
  const nLight = Math.min(lighter.length, Math.max(half, size - 1 - darker.length))
  const nDark = Math.min(darker.length, size - 1 - nLight)
  return [...lighter.slice(0, nLight).reverse(), color, ...darker.slice(0, nDark)]
}

