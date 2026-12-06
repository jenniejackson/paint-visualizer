/**
 * Paints surfaces onto one photo. Holds the photo's pixels and each surface's
 * mask, and produces either the full composite (every visible surface) or a
 * single surface's paint layer (used for the live brush preview).
 *
 * Pure TypeScript with no DOM: runs in the image worker, or on the main
 * thread when workers aren't available.
 */
import { featherMask, maskBounds, type Mask, type Rect } from '../mask'
import { NEUTRAL_SCENE, recolorInto, regionStats, sceneLight, type RegionStats, type SceneLight, type Sheen } from '../color/recolor'
import { hexToLab } from '../color/lab'
import { applyGains, type Gains } from '../color/whiteBalance'

export interface PaintLayerSpec {
  id: string
  hex: string
  sheen: Sheen
}

interface MaskEntry {
  raw: Mask
  feathered?: Mask
  bounds?: Rect | null
  stats?: RegionStats
}

/** Feather radius in working-copy pixels (about 2–3 px of soft edge on a 2048 px photo). */
export const FEATHER_RADIUS = 1

export class PaintRenderer {
  private base: Uint8ClampedArray | null = null
  private width = 0
  private height = 0
  private masks = new Map<string, MaskEntry>()
  /** How bright a white surface is in this photo, and the light's colour (lazy). */
  private scene: SceneLight | null = null

  setBase(pixels: Uint8ClampedArray, width: number, height: number): void {
    this.base = pixels
    this.width = width
    this.height = height
    this.scene = null
    // Shading statistics depend on the pixels: recompute lazily.
    for (const e of this.masks.values()) e.stats = undefined
  }

  get hasBase() {
    return this.base !== null
  }

  setMask(id: string, data: Uint8Array): void {
    this.masks.set(id, { raw: { width: this.width, height: this.height, data } })
  }

  dropMask(id: string): void {
    this.masks.delete(id)
  }

  clear(): void {
    this.base = null
    this.scene = null
    this.masks.clear()
  }

  private light(): SceneLight {
    if (!this.base) return NEUTRAL_SCENE
    return (this.scene ??= sceneLight(this.base))
  }

  private entry(id: string): MaskEntry | undefined {
    const e = this.masks.get(id)
    if (!e || !this.base) return e
    if (e.bounds === undefined) e.bounds = maskBounds(e.raw)
    if (e.bounds && !e.feathered) e.feathered = featherMask(e.raw, FEATHER_RADIUS)
    if (!e.stats) e.stats = regionStats(this.base, e.raw.data)
    return e
  }

  /**
   * The photo with every listed surface painted, in order (later ones on top).
   * With `transparent`, only the paint is returned (alpha = coverage), for
   * drawing surfaces that sit above the one being edited.
   */
  composite(layers: PaintLayerSpec[], transparent = false, light: Gains | null = null): Uint8ClampedArray {
    if (!this.base) throw new Error('No photo loaded')
    const out = transparent ? new Uint8ClampedArray(this.base.length) : this.base.slice()
    for (const l of layers) {
      const e = this.entry(l.id)
      if (!e?.bounds || !e.feathered || !e.stats) continue
      const pad = FEATHER_RADIUS * 2 + 1
      const rect = {
        x0: Math.max(0, e.bounds.x0 - pad), y0: Math.max(0, e.bounds.y0 - pad),
        x1: Math.min(this.width, e.bounds.x1 + pad), y1: Math.min(this.height, e.bounds.y1 + pad),
      }
      recolorInto(this.base, out, this.width, e.feathered.data, { target: hexToLab(l.hex), sheen: l.sheen, stats: e.stats, scene: this.light() }, rect, transparent)
    }
    // Simulated lighting applies to the finished picture (paint and room alike).
    if (light) applyGains(out, light, out)
    return out
  }

  /**
   * One surface's paint over the whole photo (no mask), using that surface's
   * current shading statistics. The app masks it on screen while you brush.
   */
  layer(spec: PaintLayerSpec, light: Gains | null = null): Uint8ClampedArray {
    if (!this.base) throw new Error('No photo loaded')
    const e = this.entry(spec.id)
    const stats = e?.stats ?? regionStats(this.base, null)
    const out = this.base.slice()
    recolorInto(this.base, out, this.width, null, { target: hexToLab(spec.hex), sheen: spec.sheen, stats, scene: this.light() })
    if (light) applyGains(out, light, out)
    return out
  }
}
