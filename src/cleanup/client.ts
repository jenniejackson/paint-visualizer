/**
 * Main-thread handle on the clean-up worker: download progress for the UI,
 * and replies as promises.
 *
 * Tests and screenshots can replace the model by setting
 * `globalThis.__PV_INPAINT_FAKE__` to an `Inpainter` (no download).
 */
import { useSyncExternalStore } from 'react'
import { removeArea, type Inpainter } from './inpaint'
import type { CleanupDevice, CleanupModelId, CleanupRequest, CleanupResponse, RemoveResult } from './protocol'

export interface CleanupStatus {
  state: 'idle' | 'loading' | 'ready' | 'error'
  model?: CleanupModelId
  loaded: number
  total: number
  device?: CleanupDevice
  step?: string
}

let status: CleanupStatus = { state: 'idle', loaded: 0, total: 0 }
const listeners = new Set<() => void>()
function setStatus(patch: Partial<CleanupStatus>) {
  status = { ...status, ...patch }
  for (const fn of listeners) fn()
}
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export function useCleanupStatus(): CleanupStatus {
  return useSyncExternalStore(subscribe, () => status)
}

let worker: Worker | null = null
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
let nextId = 1

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./inpaint.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (ev: MessageEvent<CleanupResponse>) => {
    const msg = ev.data
    if (msg.type === 'progress') { setStatus({ state: 'loading', model: msg.model, loaded: msg.loaded, total: msg.total }); return }
    if (msg.type === 'ready') { setStatus({ state: 'ready', model: msg.model, device: msg.device, step: undefined }); return }
    if (msg.type === 'step') { setStatus({ step: msg.text }); return }
    const p = pending.get(msg.id)
    if (!p) return
    pending.delete(msg.id)
    if (msg.type === 'result') p.resolve(msg.result)
    else p.reject(new Error(msg.error))
  }
  worker.onerror = (ev) => {
    ev.preventDefault()
    // Usually the device ran out of memory loading the model.
    for (const p of pending.values()) p.reject(new Error('out of memory: the clean-up helper stopped'))
    pending.clear()
    worker?.terminate()
    worker = null
    setStatus({ state: 'error', step: undefined })
  }
  return worker
}

function call<T>(req: Omit<Extract<CleanupRequest, { type: 'remove' }>, 'id'> | { type: 'release' }, transfer: Transferable[] = []): Promise<T> {
  const w = getWorker()
  const id = nextId++
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
    w.postMessage({ ...req, id }, transfer)
  })
}

/** Fill in what `mask` marks. `photo` is the photo as it is now, not white-balanced. */
export async function removeClutter(model: CleanupModelId, photo: { width: number; height: number; data: Uint8ClampedArray }, mask: Uint8Array): Promise<RemoveResult> {
  const fake = (globalThis as { __PV_INPAINT_FAKE__?: Inpainter }).__PV_INPAINT_FAKE__
  if (fake) {
    const t0 = performance.now()
    const p = await removeArea({ ...photo, data: photo.data.slice() }, mask, fake)
    return { patch: p && { x: p.x, y: p.y, width: p.image.width, height: p.image.height, data: p.image.data }, device: { kind: 'wasm' }, ms: Math.round(performance.now() - t0) }
  }
  if (status.state !== 'ready' || status.model !== model) setStatus({ state: 'loading', model, loaded: 0, total: 0, step: undefined })
  try {
    const data = photo.data.slice()
    const m = mask.slice()
    const r = await call<RemoveResult>({ type: 'remove', model, photo: data, width: photo.width, height: photo.height, mask: m }, [data.buffer, m.buffer])
    setStatus({ state: 'ready', step: undefined })
    return r
  } catch (err) {
    setStatus({ state: 'error', step: undefined })
    throw err
  }
}

/**
 * Free the model's memory (e.g. when leaving the clean-up tools). The file stays cached.
 * The worker is closed, not just told to let go: WebAssembly memory never shrinks, so
 * closing it is the only sure way to hand all of it back (iPad Safari reloads the page
 * when it runs out).
 */
export function releaseCleanup(): void {
  if (!worker) return
  for (const p of pending.values()) p.reject(new Error('cancelled'))
  pending.clear()
  worker.terminate()
  worker = null
  setStatus({ state: 'idle', step: undefined })
}

const MB = 1024 * 1024
/** e.g. "12 of 208 MB", or null when nothing is downloading. */
export function cleanupDownloadText(s: CleanupStatus): string | null {
  if (s.state !== 'loading' || !s.total || s.loaded >= s.total) return null
  return `${Math.round(s.loaded / MB)} of ${Math.round(s.total / MB)} MB`
}
