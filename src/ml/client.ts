/**
 * Main-thread handle on the ML worker: prepares photo sizes, tracks model
 * download progress for the UI, and turns replies into promises.
 *
 * Tests can replace the worker by setting `globalThis.__PV_ML_FAKE__`
 * (see tests/e2e) so the UI can be exercised without downloading models.
 */
import { releaseCleanup } from '../cleanup/client'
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

/** Status messages are shared; replies go to whoever asked. */
function onMessage(msg: MlResponse) {
  if (msg.type === 'progress') { setStatus(msg.model, { state: 'loading', loaded: msg.loaded, total: msg.total }); return }
  if (msg.type === 'ready') { setStatus(msg.model, { state: 'ready', device: msg.device }); return }
  if (msg.type === 'step') { setStatus(msg.model, { step: msg.text }); return }
  const p = pending.get(msg.id)
  if (!p) return
  pending.delete(msg.id)
  if (msg.type === 'result') p.resolve(msg.result)
  else p.reject(new Error(msg.error))
}

const newWorker = () => new Worker(new URL('./ml.worker.ts', import.meta.url), { type: 'module' })

/** The long-lived worker for tap-to-select. */
function getWorker(): Worker {
  if (worker) return worker
  worker = newWorker()
  worker.onmessage = (ev: MessageEvent<MlResponse>) => onMessage(ev.data)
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

/** Thrown when the detection helper crashed or went silent (on phones and tablets: almost always memory). */
export class DetectionStopped extends Error {}

/** No word from detection for this long means it died without saying so (iPad Safari can do that). */
const SILENCE_MS = 4 * 60 * 1000

/**
 * Detection runs in a worker of its own, which is closed when it's done. Closing it is the only
 * sure way to hand back all the memory its two models used, so the next photo starts fresh
 * instead of running out of memory on the second or third photo (iPad).
 */
function callDetection<T>(req: MlCall, transfer: Transferable[]): Promise<T> {
  const fake = (globalThis as { __PV_ML_FAKE__?: Fake }).__PV_ML_FAKE__
  if (fake) return fake.handle(req) as Promise<T>
  const w = newWorker()
  const id = nextId++
  return new Promise<T>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = () => { clearTimeout(timer); pending.delete(id); w.terminate() }
    const fail = (why: string) => { finish(); reject(new DetectionStopped(why)) }
    const wake = () => { clearTimeout(timer); timer = setTimeout(() => fail('Detection stopped responding.'), SILENCE_MS) }
    pending.set(id, { resolve: (v) => { finish(); resolve(v as T) }, reject: (e) => { finish(); reject(e) } })
    w.onmessage = (ev: MessageEvent<MlResponse>) => { wake(); onMessage(ev.data) }
    w.onerror = (ev) => { ev.preventDefault(); fail('The detection helper stopped unexpectedly.') }
    wake()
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
  // Free the clean-up model first (it reloads when it's next used).
  releaseCleanup()
  return withStatus('segment', () =>
    callDetection<SegmentResult>({ type: 'segment', input, iw, ih, mid, mw, mh, square, width, height }, [input.buffer, mid.buffer, square.buffer]))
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
