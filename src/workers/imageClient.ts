/**
 * Promise wrapper around the image worker, with a main-thread fallback for
 * browsers without OffscreenCanvas (older iPadOS).
 */
import type { WorkerRequest, WorkerResponse } from './image.worker'
import { domKit, processBitmap, type ProcessedPhoto } from '../photo/process'
import { applyGains, type Gains } from '../color/whiteBalance'

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never
type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void }

let worker: Worker | null | undefined
const pending = new Map<number, Pending>()
let nextId = 1

function getWorker(): Worker | null {
  if (worker !== undefined) return worker
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return (worker = null)
  try {
    worker = new Worker(new URL('./image.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const p = pending.get(ev.data.id)
      if (!p) return
      pending.delete(ev.data.id)
      if (ev.data.ok) p.resolve(ev.data.result)
      else p.reject(new Error(ev.data.error))
    }
    worker.onerror = (ev) => {
      ev.preventDefault()
      for (const p of pending.values()) p.reject(new Error('Image worker failed'))
      pending.clear()
      worker?.terminate()
      worker = null // fall back to the main thread from now on
    }
  } catch {
    worker = null
  }
  return worker
}

export function call<T>(req: DistributiveOmit<WorkerRequest, 'id'>, transfer: Transferable[] = []): Promise<T> | null {
  const w = getWorker()
  if (!w) return null
  const id = nextId++
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
    w.postMessage({ ...req, id }, transfer)
  })
}

export async function processPhoto(blob: Blob, orientation: number): Promise<ProcessedPhoto> {
  const viaWorker = call<ProcessedPhoto>({ type: 'process', blob, orientation })
  if (viaWorker) {
    try {
      return await viaWorker
    } catch (err) {
      // Some browsers can't decode in workers (e.g. HEIC); retry on the main thread.
      console.warn('Worker processing failed, retrying on main thread', err)
    }
  }
  const bmp = await createImageBitmap(blob)
  try {
    return await processBitmap(bmp, { orientation }, domKit)
  } finally {
    bmp.close()
  }
}

/** Returns corrected pixels. The input array is transferred (unusable afterward) when the worker is used. */
export async function whiteBalancePixels(pixels: Uint8ClampedArray, gains: Gains): Promise<Uint8ClampedArray> {
  const viaWorker = call<Uint8ClampedArray>({ type: 'wb', pixels, gains }, [pixels.buffer])
  if (viaWorker) return viaWorker
  return applyGains(pixels, gains, pixels)
}
