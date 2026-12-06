import { describe, expect, it } from 'vitest'
import { NEUTRAL_SCENE, paintFromPhoto, recolorInto, regionStats, sceneLight, SHEENS, type SceneLight, type Sheen } from '../src/color/recolor'
import { deltaE2000 } from '../src/color/deltaE'
import { hexToLab, parseHex, rgbToLab, type RGB8 } from '../src/color/lab'
import { PaintRenderer } from '../src/render/renderer'

/** A 1-row image from a list of RGB pixels. */
const img = (px: RGB8[]) => Uint8ClampedArray.from(px.flatMap(([r, g, b]) => [r, g, b, 255]))
const at = (d: Uint8ClampedArray, i: number): RGB8 => [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]]
const gray = (v: number): RGB8 => [v, v, v]

function paint(src: Uint8ClampedArray, hex: string, sheen: Sheen = 'eggshell', mask: Uint8Array | null = null) {
  const out = src.slice()
  recolorInto(src, out, src.length / 4, mask, { target: hexToLab(hex), sheen, stats: regionStats(src, mask) })
  return out
}

describe('recoloring', () => {
  it('turns an evenly lit wall into the paint colour itself', () => {
    for (const [wall, hex] of [[[200, 190, 170], '#5b7f95'], [[30, 40, 70], '#f2efe6'], [[120, 120, 120], '#b03a2e']] as [RGB8, string][]) {
      const out = paint(img([wall, wall, wall]), hex)
      expect(deltaE2000(rgbToLab(at(out, 1)), hexToLab(hex))).toBeLessThan(1)
    }
  })

  it('keeps shadows and highlights in the same order and the average near the target', () => {
    const src = img([gray(90), gray(140), gray(170), gray(200)])
    const out = paint(src, '#a7b8a1')
    const L = [0, 1, 2, 3].map((i) => rgbToLab(at(out, i)).L)
    expect(L[0]).toBeLessThan(L[1])
    expect(L[1]).toBeLessThan(L[2])
    expect(L[2]).toBeLessThan(L[3])
    const mean = L.reduce((a, b) => a + b) / 4
    expect(Math.abs(mean - hexToLab('#a7b8a1').L)).toBeLessThan(4)
  })

  it('keeps real shading when painting a dark navy wall white', () => {
    // A navy wall in light (L ~30) and in shadow (L ~20).
    const lit: RGB8 = [40, 55, 95], shade: RGB8 = [22, 33, 62]
    const out = paint(img([lit, lit, lit, shade]), '#f4f1ea')
    const Llit = rgbToLab(at(out, 0)).L, Lshade = rgbToLab(at(out, 3)).L
    // A plain L shift would leave the shadow only ~10 L darker; real light makes it much darker.
    expect(Llit - Lshade).toBeGreaterThan(15)
    // ...and the colour is the new paint's, not navy.
    expect(Math.abs(rgbToLab(at(out, 3)).b - rgbToLab(at(out, 0)).b)).toBeLessThan(4)
  })

  it('does not blow out highlights on very light paint', () => {
    const src = img([gray(150), gray(150), gray(150), gray(240)])
    const out = paint(src, '#fbfbf8')
    expect(Math.max(...at(out, 3))).toBeLessThan(255)
  })

  it('makes glossier sheens show slightly brighter highlights, subtly', () => {
    const src = img([gray(120), gray(120), gray(120), gray(230)])
    const hi = SHEENS.map((s) => rgbToLab(at(paint(src, '#6d8fb3', s), 3)).L)
    for (let i = 1; i < hi.length; i++) expect(hi[i]).toBeGreaterThanOrEqual(hi[i - 1] - 0.01)
    expect(hi[hi.length - 1] - hi[0]).toBeLessThan(15)
    expect(hi[hi.length - 1] - hi[0]).toBeGreaterThan(1)
  })

  it('blends through the mask and leaves unmasked pixels alone', () => {
    const src = img([gray(128), gray(128), gray(128)])
    const out = paint(src, '#c0392b', 'eggshell', Uint8Array.from([255, 128, 0]))
    expect(at(out, 2)).toEqual(gray(128))
    const full = at(out, 0), half = at(out, 1)
    expect(Math.abs(half[0] - (full[0] + 128) / 2)).toBeLessThan(2)
  })
})

describe('paint renderer', () => {
  it('paints surfaces in order, later ones on top, and skips empty masks', () => {
    const w = 8, h = 8
    const base = new Uint8ClampedArray(w * h * 4).fill(150)
    const r = new PaintRenderer()
    r.setBase(base, w, h)
    const left = new Uint8Array(w * h), all = new Uint8Array(w * h).fill(255)
    for (let y = 0; y < h; y++) for (let x = 0; x < 4; x++) left[y * w + x] = 255
    r.setMask('walls', all)
    r.setMask('accent', left)
    r.setMask('empty', new Uint8Array(w * h))
    const out = r.composite([
      { id: 'walls', hex: '#2e86c1', sheen: 'eggshell' },
      { id: 'accent', hex: '#c0392b', sheen: 'eggshell' },
      { id: 'empty', hex: '#00ff00', sheen: 'eggshell' },
    ])
    const px = (x: number, y: number) => at(out, y * w + x)
    expect(deltaE2000(rgbToLab(px(0, 4)), hexToLab('#c0392b'))).toBeLessThan(1.5)
    expect(deltaE2000(rgbToLab(px(7, 4)), hexToLab('#2e86c1'))).toBeLessThan(1.5)
    expect(base[0]).toBe(150)
    expect(parseHex('#c0392b')).not.toBeNull()
  })
  it('can return only the paint, as a see-through layer', () => {
    const w = 20, h = 1
    const r = new PaintRenderer()
    r.setBase(new Uint8ClampedArray(w * h * 4).fill(150), w, h)
    const mask = new Uint8Array(w)
    mask.fill(255, 0, 10)
    r.setMask('door', mask)
    const out = r.composite([{ id: 'door', hex: '#2e86c1', sheen: 'eggshell' }], true)
    expect(out[2 * 4 + 3]).toBe(255) // inside
    expect(out[10 * 4 + 3]).toBeGreaterThan(0) // soft edge
    expect(out[10 * 4 + 3]).toBeLessThan(255)
    expect(out[18 * 4 + 3]).toBe(0) // outside: see-through
    expect(deltaE2000(rgbToLab(at(out, 10)), hexToLab('#2e86c1'))).toBeLessThan(2)
  })
})

describe('scene light', () => {
  /** A 40×40 photo: mostly `base`, with a 6% patch of `bright` (its whitest surface) and a blown-out window. */
  const room = (base: RGB8, bright: RGB8) => {
    const px: RGB8[] = []
    for (let i = 0; i < 1600; i++) px.push(i < 96 ? bright : i < 140 ? [255, 255, 255] : base)
    return img(px)
  }

  it('reads a dim photo as dim, ignoring blown-out windows', () => {
    const s = sceneLight(room(gray(110), gray(190)))
    // A white surface at sRGB 190 is Y ≈ 0.51, about 0.6 of a chip white.
    expect(s.exposure).toBeGreaterThan(0.55)
    expect(s.exposure).toBeLessThan(0.66)
  })

  it('leaves a well exposed photo at chip brightness and never goes below the floor', () => {
    expect(sceneLight(room(gray(150), gray(245))).exposure).toBe(1)
    expect(sceneLight(room(gray(20), gray(40))).exposure).toBe(0.5)
  })

  it('picks up a warm light gently and keeps brightness', () => {
    const { tint } = sceneLight(room(gray(110), [205, 185, 150]))
    expect(tint[0]).toBeGreaterThan(1)
    expect(tint[2]).toBeLessThan(1)
    expect(tint[2]).toBeGreaterThanOrEqual(0.87)
    expect(0.2126 * tint[0] + 0.7152 * tint[1] + 0.0722 * tint[2]).toBeCloseTo(1, 5)
  })

  it('makes white paint in a dim photo as bright as the room’s own whites, not brighter', () => {
    const src = room(gray(110), gray(190))
    const mask = new Uint8Array(1600).fill(255, 200, 600)
    const scene: SceneLight = sceneLight(src)
    const run = (sc: SceneLight) => {
      const out = src.slice()
      recolorInto(src, out, 40, mask, { target: hexToLab('#f4f2ea'), sheen: 'eggshell', stats: regionStats(src, mask), scene: sc })
      return rgbToLab(at(out, 300)).L
    }
    const before = run(NEUTRAL_SCENE), after = run(scene)
    const roomWhite = rgbToLab(gray(190)).L
    expect(before).toBeGreaterThan(94)
    expect(Math.abs(after - roomWhite)).toBeLessThan(4)
  })
})

describe('paintFromPhoto (eyedropper lighting correction)', () => {
  it('is a no-op for a neutral, full-exposure scene', () => {
    expect(paintFromPhoto([196, 192, 187], NEUTRAL_SCENE)).toEqual([196, 192, 187])
  })
  it('undoes the exposure the renderer applies, keeping the hue', () => {
    // Render a flat patch of Natural Gray into a photo exposed at 0.7 and read it back.
    const scene = { exposure: 0.7, tint: [1, 1, 1] as [number, number, number] }
    const src = new Uint8ClampedArray(4 * 16).fill(128)
    const out = new Uint8ClampedArray(src.length)
    const mask = new Uint8Array(16).fill(255)
    recolorInto(src, out, 4, mask, { target: hexToLab('#c4c0bb'), sheen: 'flat', stats: regionStats(src, mask), scene })
    const seen: [number, number, number] = [out[0], out[1], out[2]]
    expect(seen[1]).toBeLessThan(180) // darker than the chip in this photo
    const back = paintFromPhoto(seen, scene)
    expect(deltaE2000(rgbToLab(back), hexToLab('#c4c0bb'))).toBeLessThan(1.5)
  })
  it('removes the light tint', () => {
    const warm = { exposure: 1, tint: [1.08, 1, 0.9] as [number, number, number] }
    const back = paintFromPhoto([212, 196, 170], warm)
    const raw = rgbToLab([212, 196, 170])
    expect(rgbToLab(back).b).toBeLessThan(raw.b) // less yellow once the warm light is taken out
  })
})
