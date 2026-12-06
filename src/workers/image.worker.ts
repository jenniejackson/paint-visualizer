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
  | { id: number; type: 'paint:base'; slot?: string; pixels: Uint8ClampedArray; width: number; height: number }
  | { id: number; type: 'paint:mask'; slot?: string; surfaceId: string; data: Uint8Array }
  | { id: number; type: 'paint:dropMask'; slot?: string; surfaceId: string }
  | { id: number; type: 'paint:composite'; slot?: string; layers: PaintLayerSpec[]; transparent?: boolean; light?: Gains | null }
  | { id: number; type: 'paint:layer'; slot?: string; layer: PaintLayerSpec; light?: Gains | null }
  | { id: number; type: 'paint:release'; slot: string }

export type WorkerResponse = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string }

declare const self: DedicatedWorkerGlobalScope

/**
 * One renderer per slot: the open photo uses the default slot; the compare
 * and final room views render other photos and schemes in their own slots.
 */
const painters = new Map<string, PaintRenderer>()
const painterFor = (slot = 'main') => {
  let p = painters.get(slot)
  if (!p) painters.set(slot, (p = new PaintRenderer()))
  return p
}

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
    } else if (msg.type === 'paint:release') {
      painters.delete(msg.slot)
      self.postMessage({ id: msg.id, ok: true, result: null } satisfies WorkerResponse)
    } else if (msg.type === 'paint:base') {
      painterFor(msg.slot).setBase(msg.pixels, msg.width, msg.height)
      self.postMessage({ id: msg.id, ok: true, result: null } satisfies WorkerResponse)
    } else if (msg.type === 'paint:mask') {
      painterFor(msg.slot).setMask(msg.surfaceId, msg.data)
      self.postMessage({ id: msg.id, ok: true, result: null } satisfies WorkerResponse)
    } else if (msg.type === 'paint:dropMask') {
      painterFor(msg.slot).dropMask(msg.surfaceId)
      self.postMessage({ id: msg.id, ok: true, result: null } satisfies WorkerResponse)
    } else if (msg.type === 'paint:composite' || msg.type === 'paint:layer') {
      const painter = painterFor(msg.slot)
      if (!painter.hasBase) throw new Error('NO_BASE')
      const out = msg.type === 'paint:composite' ? painter.composite(msg.layers, msg.transparent, msg.light ?? null) : painter.layer(msg.layer, msg.light ?? null)
      self.postMessage({ id: msg.id, ok: true, result: out } satisfies WorkerResponse, [out.buffer])
    }
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) } satisfies WorkerResponse)
  }
}
