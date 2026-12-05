/// <reference lib="webworker" />
/**
 * Image processing off the main thread so the UI never freezes.
 * Messages: `process` (decode + working copy + thumbnail) and `wb`
 * (apply white-balance gains to RGBA pixels).
 */
import { processBitmap, offscreenKit } from '../photo/process'
import { applyGains, type Gains } from '../color/whiteBalance'

export type WorkerRequest =
  | { id: number; type: 'process'; blob: Blob; orientation: number }
  | { id: number; type: 'wb'; pixels: Uint8ClampedArray; gains: Gains }

export type WorkerResponse = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string }

declare const self: DedicatedWorkerGlobalScope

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
    }
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) } satisfies WorkerResponse)
  }
}
