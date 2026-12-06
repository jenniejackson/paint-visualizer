/// <reference lib="webworker" />
/**
 * Image processing off the main thread so the UI never freezes.
 * Messages: `process` (decode + working copy + thumbnail), `wb`
 * (apply white-balance gains to RGBA pixels) and `paint:*` (recolour
 * surfaces; see render/renderer.ts).
 */
import { processBitmap, offscreenKit } from '../photo/process'
import { applyGains, type Gains } from '../color/whiteBalance'
import { PaintRenderer, type PaintLayerSpec } from '../render/renderer'

export type WorkerRequest =
  | { id: number; type: 'process'; blob: Blob; orientation: number }
  | { id: number; type: 'wb'; pixels: Uint8ClampedArray; gains: Gains }
  | { id: number; type: 'paint:base'; pixels: Uint8ClampedArray; width: number; height: number }
  | { id: number; type: 'paint:mask'; surfaceId: string; data: Uint8Array }
  | { id: number; type: 'paint:dropMask'; surfaceId: string }
  | { id: number; type: 'paint:composite'; layers: PaintLayerSpec[]; transparent?: boolean; light?: Gains | null }
  | { id: number; type: 'paint:layer'; layer: PaintLayerSpec; light?: Gains | null }

export type WorkerResponse = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string }

declare const self: DedicatedWorkerGlobalScope

const painter = new PaintRenderer()

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data
  try {
    if (msg.type === 'process') {
      const bmp = await createImageBitmap(msg.blob)
      try {
        const result = await processBitmap(bmp, { orientation: msg.orientation }, offscreenKit)
        self.postMessage({ id: msg.id, ok: true, result } satisfies WorkerResponse)
      } finally {
        bmp.close()
      }
    } else if (msg.type === 'wb') {
      applyGains(msg.pixels, msg.gains, msg.pixels)
      self.postMessage({ id: msg.id, ok: true, result: msg.pixels } satisfies WorkerResponse, [msg.pixels.buffer])
    } else if (msg.type === 'paint:base') {
      painter.setBase(msg.pixels, msg.width, msg.height)
      self.postMessage({ id: msg.id, ok: true, result: null } satisfies WorkerResponse)
    } else if (msg.type === 'paint:mask') {
      painter.setMask(msg.surfaceId, msg.data)
      self.postMessage({ id: msg.id, ok: true, result: null } satisfies WorkerResponse)
    } else if (msg.type === 'paint:dropMask') {
      painter.dropMask(msg.surfaceId)
      self.postMessage({ id: msg.id, ok: true, result: null } satisfies WorkerResponse)
    } else if (msg.type === 'paint:composite' || msg.type === 'paint:layer') {
      if (!painter.hasBase) throw new Error('NO_BASE')
      const out = msg.type === 'paint:composite' ? painter.composite(msg.layers, msg.transparent, msg.light ?? null) : painter.layer(msg.layer, msg.light ?? null)
      self.postMessage({ id: msg.id, ok: true, result: out } satisfies WorkerResponse, [out.buffer])
    }
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) } satisfies WorkerResponse)
  }
}
