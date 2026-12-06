/** A synthetic bathroom photo and a fake, confused SegFormer output for it. */
export const W = 1024, H = 768
export type K = 'ceiling' | 'wall' | 'tile' | 'glass' | 'vanity' | 'mirror' | 'frame' | 'floor' | 'counter'
// Bathroom: left wall with mirror over a wood vanity, right half a tiled shower behind a glass door.
export function kind(x: number, y: number): K {
  if (y < 150 - (x < 300 ? (300 - x) * 0.35 : 0)) return 'ceiling'
  if (y > 700) return 'floor'
  if (x >= 500 && x < 980) { if (x >= 560 && x < 900 && y > 220) return 'glass'; return 'tile' }
  if (x >= 60 && x < 420 && y >= 470 && y < 500) return 'counter'
  if (x >= 60 && x < 420 && y >= 500 && y < 700) return 'vanity'
  if (x >= 90 && x < 390 && y >= 180 && y < 430) return x < 100 || x >= 380 || y < 190 || y >= 420 ? 'frame' : 'mirror'
  return 'wall'
}
export function image() {
  const px = new Uint8ClampedArray(W * H * 4)
  let seed = 3
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = kind(x, y)
    let c = [0, 0, 0]
    const light = 1.03 - 0.2 * Math.hypot((x - 250) / W, (y - 250) / H)
    const grout = (x % 34 < 2) || (y % 68 < 2)
    switch (k) {
      case 'ceiling': c = [236, 232, 224]; break
      case 'wall': c = [228, 218, 200]; break
      case 'tile': c = grout ? [150, 160, 155] : [40, 78, 74]; break
      case 'glass': c = grout ? [160, 170, 166] : [62, 96, 92]; break
      case 'vanity': c = [160 + 20 * Math.sin(x / 3 + Math.sin(y / 9)), 100, 55]; if ((x - 60) % 120 < 3 || (y - 500) % 66 < 3) c = [90, 55, 30]; break
      case 'mirror': c = x > 240 ? [50, 80, 76] : [212, 201, 182]; break // the wall behind you, and the shower, reflected
      case 'frame': c = [246, 246, 244]; break
      case 'floor': c = (x % 12 < 1 || y % 12 < 1) ? [120, 120, 118] : [200, 200, 196]; break
      case 'counter': c = [235, 235, 232]; break
    }
    const f = light * (1 + (rnd() - 0.5) * 0.03)
    const i = (y * W + x) * 4
    px[i] = c[0] * f; px[i + 1] = c[1] * f; px[i + 2] = c[2] * f; px[i + 3] = 255
  }
  return px
}
// A confused model, like on Jennie's photo: tile and some of the vanity called wall, the glass door partly "door",
// stretches of the ceiling called "lamp" (36).
export function logits(lw: number, lh: number) {
  const n = lw * lh, out = new Float32Array(150 * n)
  let seed = 11
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
    const X = ((x + 0.5) / lw) * W, Y = ((y + 0.5) / lh) * H
    const k = kind(X, Y)
    const pick: Record<K, number> = {
      ceiling: Math.sin(X / 70) > 0.4 ? 36 : 5, wall: 0, tile: 0, glass: Math.sin(X / 60 + Y / 90) > 0 ? 14 : 0, vanity: Math.sin(X / 50) > 0.3 ? 0 : 10,
      mirror: 27, frame: 27, floor: 3, counter: 70,
    }
    out[pick[k] * n + y * lw + x] += 7
    for (let c = 0; c < 150; c++) out[c * n + y * lw + x] += (rnd() - 0.5) * 0.8
  }
  return out
}
