/**
 * Main-thread handle on the ML worker: prepares photo sizes, tracks model
 * download progress for the UI, and turns replies into promises.
 *
 * Tests can replace the worker by setting `globalThis.__PV_ML_FAKE__`
 * (see tests/e2e) so the UI can be exercised without downloading models.
 */
import type { DecodeResult, MlDevice, MlRequest, MlResponse, ModelName, SegmentResult, SelectPoint } from './protocol'

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never
export type MlCall = DistributiveOmit<MlRequest, 'id'>

export interface ModelStatus {
  state: 'idle' | 'loading' | 'ready' | 'error'
  loaded: number
  total: number
  device?: MlDevice
  /** What a running request is doing now (detection only). */
  step?: string
}

interface Fake { handle(req: MlCall): Promise<unknown> }

const statuses: Record<ModelName, ModelStatus> = {
  segment: { state: 'idle', loaded: 0, total: 0 },
  select: { state: 'idle', loaded: 0, total: 0 },
}
const listeners = new Set<() => void>()
export function modelStatus(name: ModelName): ModelStatus { return statuses[name] }
export function subscribeModels(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
function setStatus(name: ModelName, patch: Partial<ModelStatus>) {
  statuses[name] = { ...statuses[name], ...patch }
  for (const fn of listeners) fn()
}

let worker: Worker | null = null
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
let nextId = 1

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./ml.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (ev: MessageEvent<MlResponse>) => {
    const msg = ev.data
    if (msg.type === 'progress') { setStatus(msg.model, { state: 'loading', loaded: msg.loaded, total: msg.total }); return }
    if (msg.type === 'ready') { setStatus(msg.model, { state: 'ready', device: msg.device }); return }
    if (msg.type === 'step') { setStatus(msg.model, { step: msg.text }); return }
    const p = pending.get(msg.id)
    if (!p) return
    pending.delete(msg.id)
    if (msg.type === 'result') p.resolve(msg.result)
    else p.reject(new Error(msg.error))
  }
  worker.onerror = (ev) => {
    ev.preventDefault()
    for (const p of pending.values()) p.reject(new Error('The detection helper stopped unexpectedly.'))
    pending.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

function call<T>(req: MlCall, transfer: Transferable[] = []): Promise<T> {
  const fake = (globalThis as { __PV_ML_FAKE__?: Fake }).__PV_ML_FAKE__
  if (fake) return fake.handle(req) as Promise<T>
  const w = getWorker()
  const id = nextId++
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
    w.postMessage({ ...req, id }, transfer)
  })
}

async function withStatus<T>(name: ModelName, run: () => Promise<T>): Promise<T> {
  if (statuses[name].state !== 'ready') setStatus(name, { state: 'loading' })
  try {
    const r = await run()
    if (statuses[name].state !== 'ready') setStatus(name, { state: 'ready' })
    return r
  } catch (err) {
    setStatus(name, { state: 'error' })
    throw err
  }
}

// ----- sizing ----------------------------------------------------------------

/** Pixels of `source` scaled to w × h. */
export function scalePixels(source: CanvasImageSource, w: number, h: number): Uint8ClampedArray {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h).data
  c.width = c.height = 0 // free memory now (Safari)
  return data
}

/** Size with the long side at most `maxLong`, never enlarged. */
export function fitLong(width: number, height: number, maxLong: number): [number, number] {
  const s = Math.min(1, maxLong / Math.max(width, height))
  return [Math.max(1, Math.round(width * s)), Math.max(1, Math.round(height * s))]
}

/** SegFormer-B5 input: short side 640 (what it was trained at), long side at most 1280 (panoramas). */
export function segmentInputSize(width: number, height: number): [number, number] {
  const s = Math.min(640 / Math.min(width, height), 1280 / Math.max(width, height))
  return [Math.max(32, Math.round(width * s)), Math.max(32, Math.round(height * s))]
}

const MID_LONG = 1024

// ----- API -------------------------------------------------------------------

/** Suggest walls, ceiling, doors, trim and more for a photo (`source` at full working size). */
export function detectSurfaces(source: CanvasImageSource, width: number, height: number): Promise<SegmentResult> {
  const [iw, ih] = segmentInputSize(width, height)
  const [mw, mh] = fitLong(width, height, MID_LONG)
  const input = scalePixels(source, iw, ih)
  const mid = scalePixels(source, mw, mh)
  const square = scalePixels(source, 1024, 1024)
  setStatus('segment', { step: undefined })
  return withStatus('segment', () =>
    call<SegmentResult>({ type: 'segment', input, iw, ih, mid, mw, mh, square, width, height }, [input.buffer, mid.buffer, square.buffer]))
}

/** Get a photo ready for tap-to-select (the slow step, ~1–5 s). `key` identifies the photo version. */
export function prepareSelect(key: string, source: CanvasImageSource, width: number, height: number): Promise<void> {
  const [mw, mh] = fitLong(width, height, MID_LONG)
  const mid = scalePixels(source, mw, mh)
  return withStatus('select', () => call<void>({ type: 'select:image', key, mid, mw, mh, width, height }, [mid.buffer]))
}

/** Mask (full working size) for the given points on the prepared photo. */
export function decodeSelect(key: string, points: SelectPoint[]): Promise<DecodeResult> {
  return call<DecodeResult>({ type: 'select:decode', key, points })
}

export function releaseSelect(): Promise<void> {
  if (!worker && !(globalThis as { __PV_ML_FAKE__?: Fake }).__PV_ML_FAKE__) return Promise.resolve()
  return call<void>({ type: 'select:release' })
}
