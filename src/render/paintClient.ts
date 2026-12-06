/**
 * Main-thread handle on the paint renderer. Calls go to the image worker when
 * it's available; otherwise (or if the worker dies) the same renderer runs on
 * the main thread, re-fed from the state kept here.
 */
import { call } from '../workers/imageClient'
import { PaintRenderer, type PaintLayerSpec } from './renderer'
import type { Gains } from '../color/whiteBalance'

export class PaintClient {
  private base: { pixels: Uint8ClampedArray; width: number; height: number } | null = null
  private masks = new Map<string, Uint8Array>()
  private local: PaintRenderer | null = null

  private fallback(): PaintRenderer {
    if (!this.local) {
      this.local = new PaintRenderer()
      if (this.base) this.local.setBase(this.base.pixels, this.base.width, this.base.height)
      for (const [id, m] of this.masks) this.local.setMask(id, m)
    }
    return this.local
  }

  /** Run on the worker; on any failure switch to the main thread for good. */
  private async run<T>(viaWorker: () => Promise<T> | null, local: (r: PaintRenderer) => T): Promise<T> {
    if (!this.local) {
      const p = viaWorker()
      if (p) {
        try {
          return await p
        } catch (err) {
          console.warn('Paint worker failed; painting on the main thread', err)
        }
      }
    }
    return local(this.fallback())
  }

  async setBase(pixels: Uint8ClampedArray, width: number, height: number): Promise<void> {
    this.base = { pixels, width, height }
    if (this.local) return this.local.setBase(pixels, width, height)
    await this.run(() => call<null>({ type: 'paint:base', pixels, width, height }), (r) => r.setBase(pixels, width, height))
  }

  /** `data` is the live mask; the worker receives a copy. */
  async setMask(surfaceId: string, data: Uint8Array): Promise<void> {
    this.masks.set(surfaceId, data)
    if (this.local) return this.local.setMask(surfaceId, data.slice())
    await this.run(() => call<null>({ type: 'paint:mask', surfaceId, data }), (r) => r.setMask(surfaceId, data.slice()))
  }

  async dropMask(surfaceId: string): Promise<void> {
    this.masks.delete(surfaceId)
    await this.run(() => call<null>({ type: 'paint:dropMask', surfaceId }), (r) => r.dropMask(surfaceId))
  }

  composite(layers: PaintLayerSpec[], transparent = false, light: Gains | null = null): Promise<Uint8ClampedArray> {
    return this.run(() => call<Uint8ClampedArray>({ type: 'paint:composite', layers, transparent, light }), (r) => r.composite(layers, transparent, light))
  }

  layer(layer: PaintLayerSpec, light: Gains | null = null): Promise<Uint8ClampedArray> {
    return this.run(() => call<Uint8ClampedArray>({ type: 'paint:layer', layer, light }), (r) => r.layer(layer, light))
  }
}
