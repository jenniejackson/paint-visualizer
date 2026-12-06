/**
 * Dominant colours of a set of pixels (a floor, a sofa, a tile sample), found
 * with k-means in CIELAB so "close" means close to the eye, plus a plain
 * description of each ("Warm beige with yellow undertone").
 */
import { deltaE2000 } from './deltaE'
import { labToLch, labToRgb, rgbToHex, rgbToLab, type Lab } from './lab'
import { classifyUndertone, type Undertone } from './undertone'

export interface Dominant {
  lab: Lab
  hex: string
  /** Share of the pixels, 0–1 (all returned shares add up to 1). */
  weight: number
}

/** Small seeded random generator (mulberry32), so results are repeatable. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const dist2 = (p: Lab, q: Lab) => (p.L - q.L) ** 2 + (p.a - q.a) ** 2 + (p.b - q.b) ** 2

/**
 * Pick up to `max` pixels (evenly spread) from RGBA data, as Lab. With a mask
 * (same size, one byte per pixel), only pixels where it is above 127 count.
 * Nearly black and blown-out pixels are skipped: they are shadow and glare,
 * not the material's colour.
 */
export function samplePixels(rgba: ArrayLike<number>, width: number, height: number, mask?: ArrayLike<number> | null, max = 6000): Lab[] {
  let count = 0
  if (mask) { for (let i = 0; i < width * height; i++) if (mask[i] > 127) count++ } else count = width * height
  if (!count) return []
  const step = Math.max(1, Math.floor(Math.sqrt(count / max)))
  const out: Lab[] = []
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = y * width + x
      if (mask && mask[i] <= 127) continue
      const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2]
      if (rgba[i * 4 + 3] < 128) continue
      const mx = Math.max(r, g, b)
      if (mx < 14 || Math.min(r, g, b) > 251) continue
      out.push(rgbToLab([r, g, b]))
    }
  }
  return out
}

/**
 * 3–5 dominant colours. k-means (k-means++ seeding, fixed seed), then
 * clusters the eye can't tell apart (ΔE00 < 7) are merged and tiny ones
 * (under 4%) dropped.
 */
export function dominantColors(samples: Lab[], k = 5, seed = 7): Dominant[] {
  if (!samples.length) return []
  const rand = seededRandom(seed)
  const n = samples.length
  k = Math.min(k, n)
  const centers: Lab[] = [samples[Math.floor(rand() * n)]]
  const d = new Float64Array(n).fill(Infinity)
  while (centers.length < k) {
    let sum = 0
    const last = centers[centers.length - 1]
    for (let i = 0; i < n; i++) { d[i] = Math.min(d[i], dist2(samples[i], last)); sum += d[i] }
    if (sum === 0) break
    let r = rand() * sum, i = 0
    for (; i < n - 1; i++) { r -= d[i]; if (r <= 0) break }
    centers.push(samples[i])
  }
  const assign = new Int32Array(n)
  let counts: number[] = []
  for (let iter = 0; iter < 15; iter++) {
    let moved = false
    for (let i = 0; i < n; i++) {
      let best = 0, bd = Infinity
      for (let c = 0; c < centers.length; c++) { const dd = dist2(samples[i], centers[c]); if (dd < bd) { bd = dd; best = c } }
      if (assign[i] !== best) { assign[i] = best; moved = true }
    }
    const sums = centers.map(() => ({ L: 0, a: 0, b: 0 }))
    counts = centers.map(() => 0)
    for (let i = 0; i < n; i++) { const s = sums[assign[i]]; s.L += samples[i].L; s.a += samples[i].a; s.b += samples[i].b; counts[assign[i]]++ }
    for (let c = 0; c < centers.length; c++) if (counts[c]) centers[c] = { L: sums[c].L / counts[c], a: sums[c].a / counts[c], b: sums[c].b / counts[c] }
    if (!moved && iter > 0) break
  }
  let clusters = centers.map((lab, c) => ({ lab, weight: counts[c] / n })).filter((c) => c.weight > 0)
  // Merge near-identical clusters (heaviest first absorbs the others).
  clusters.sort((a, b) => b.weight - a.weight)
  const merged: { lab: Lab; weight: number }[] = []
  for (const c of clusters) {
    const into = merged.find((m) => deltaE2000(m.lab, c.lab) < 7)
    if (!into) { merged.push({ ...c }); continue }
    const w = into.weight + c.weight
    into.lab = { L: (into.lab.L * into.weight + c.lab.L * c.weight) / w, a: (into.lab.a * into.weight + c.lab.a * c.weight) / w, b: (into.lab.b * into.weight + c.lab.b * c.weight) / w }
    into.weight = w
  }
  clusters = merged.filter((c) => c.weight >= 0.04).slice(0, 5)
  const total = clusters.reduce((s, c) => s + c.weight, 0)
  return clusters.map((c) => ({ lab: c.lab, hex: rgbToHex(labToRgb(c.lab)), weight: c.weight / total }))
}

/** A plain everyday name for a colour: "beige", "warm gray", "navy". */
export function colorName(lab: Lab): string {
  const { L, C, h } = labToLch(lab)
  const inH = (a: number, b: number) => (a <= b ? h >= a && h < b : h >= a || h < b)
  if (C < 4) {
    const base = L >= 90 ? 'white' : L >= 68 ? 'light gray' : L >= 42 ? 'gray' : L >= 22 ? 'charcoal' : 'black'
    if (C < 1.5 || base === 'white' || base === 'black') return C >= 1.5 && base === 'white' && inH(50, 110) ? 'off-white' : base
    return inH(20, 120) ? (base === 'light gray' || base === 'gray' ? 'greige' : `warm ${base}`) : inH(160, 300) ? `cool ${base}` : base
  }
  if (C < 15) {
    if (inH(20, 105)) return L >= 84 ? 'cream' : L >= 62 ? 'beige' : L >= 42 ? 'taupe' : 'brown'
    if (inH(105, 160)) return L >= 60 ? 'sage' : 'olive'
    if (inH(160, 290)) return L >= 60 ? 'blue-gray' : L >= 30 ? 'slate' : 'navy'
    return L >= 60 ? 'blush' : 'mauve'
  }
  if (inH(345, 35)) return L >= 65 ? 'pink' : L >= 38 ? 'red' : 'burgundy'
  if (inH(35, 70)) return L >= 72 ? 'peach' : L >= 52 ? (C < 35 ? 'caramel' : 'orange') : L >= 28 ? (C > 40 ? 'rust' : 'brown') : 'dark brown'
  if (inH(70, 105)) return L >= 78 ? 'yellow' : L >= 55 ? 'gold' : 'bronze'
  if (inH(105, 165)) return L >= 65 ? 'light green' : L >= 38 ? 'green' : 'forest green'
  if (inH(165, 230)) return L >= 60 ? 'aqua' : L >= 35 ? 'teal' : 'deep teal'
  if (inH(230, 290)) return L >= 65 ? 'light blue' : L >= 32 ? 'blue' : 'navy'
  return L >= 60 ? 'lavender' : L >= 35 ? 'purple' : 'plum'
}

export interface Described { name: string; undertone: Undertone; text: string }

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

/** e.g. "Warm beige with a yellow undertone", "Cool gray with a blue undertone", "Warm brown". */
export function describeColor(lab: Lab): Described {
  const name = colorName(lab)
  const u = classifyUndertone(lab)
  const named = name.startsWith('warm ') || name.startsWith('cool ') ? name.slice(5) : name
  const text =
    u.strength === 'none' ? `${cap(name)}, no undertone`
    : u.strength === 'strong' ? (u.temperature === 'neutral' ? cap(named) : `${cap(u.temperature)} ${named}`)
    : `${cap(u.temperature === 'neutral' ? named : `${u.temperature} ${named}`)} with a ${u.hue} undertone`
  return { name, undertone: u, text }
}
