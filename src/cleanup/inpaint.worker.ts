/**
 * Clutter removal, off the main thread: runs an inpainting model (LaMa or
 * MI-GAN, see protocol.ts) with ONNX Runtime Web. WebGPU when the device has
 * it, WebAssembly otherwise (or if WebGPU gives a bad answer). The model file
 * is downloaded once and kept in the browser's cache.
 */
import * as ort from 'onnxruntime-web/webgpu'
import { lamaInpaint, removeArea, toChwBytes, type Inpainter, type Rgba } from './inpaint'
import { CLEANUP_MODELS, type CleanupDevice, type CleanupModelId, type CleanupRequest, type CleanupResponse, type RemoveResult } from './protocol'

const post = (msg: CleanupResponse, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer)

// Same runtime files Transformers.js uses for detection (already in the browser's cache).
const hasGpu = typeof navigator !== 'undefined' && 'gpu' in navigator
if (!ort.env.wasm.wasmPaths) {
  const prefix = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ort.env.versions.web}/dist/`
  const suffix = hasGpu ? '.asyncify' : ''
  ort.env.wasm.wasmPaths = { mjs: `${prefix}ort-wasm-simd-threaded${suffix}.mjs`, wasm: `${prefix}ort-wasm-simd-threaded${suffix}.wasm` }
}
ort.env.wasm.proxy = false

const CACHE = 'paint-visualizer-models'

/**
 * The model file, from the cache or downloaded with progress.
 *
 * Memory matters here (iPad Safari reloads the page when it runs out): the
 * download streams straight into the cache instead of being collected in
 * memory, so the only copy in memory is the one read back from the cache.
 */
async function modelBytes(id: CleanupModelId): Promise<Uint8Array> {
  const { url, mb } = CLEANUP_MODELS[id]
  let cache: Cache | null = null
  try {
    cache = await caches.open(CACHE)
    const hit = await cache.match(url)
    if (hit) return new Uint8Array(await hit.arrayBuffer())
  } catch { cache = null /* no cache (e.g. private browsing): download into memory */ }
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`Couldn't download the model (network error ${res.status}).`)
  const total = Number(res.headers.get('content-length')) || mb * 1024 * 1024
  let loaded = 0, last = 0
  const counted = res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctl) {
      loaded += chunk.length
      if (loaded - last > 1 << 20) { last = loaded; post({ type: 'progress', model: id, loaded, total }) }
      ctl.enqueue(chunk)
    },
  }))
  if (cache) {
    try {
      await cache.put(url, new Response(counted, { headers: { 'content-type': 'application/octet-stream' } }))
      post({ type: 'progress', model: id, loaded, total: loaded })
      const hit = await cache.match(url)
      if (hit) return new Uint8Array(await hit.arrayBuffer())
    } catch (err) {
      // Storage full: the stream is used up, so download again into memory below.
      console.warn('Could not keep the clean-up model on this device', err)
    }
    loaded = last = 0
    return readAll(await fetch(url), id, total)
  }
  return readAll(new Response(counted), id, total, true)
}

/** Read a response into one buffer, allocated once at its full size where the size is known. */
async function readAll(res: Response, id: CleanupModelId, total: number, counted = false): Promise<Uint8Array> {
  if (!res.ok || !res.body) throw new Error(`Couldn't download the model (network error ${res.status}).`)
  const size = Number(res.headers.get('content-length')) || 0
  const reader = res.body.getReader()
  let buf = new Uint8Array(size || total)
  let loaded = 0, last = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (loaded + value.length > buf.length) {
      const bigger = new Uint8Array(Math.max(buf.length * 1.5, loaded + value.length))
      bigger.set(buf.subarray(0, loaded))
      buf = bigger
    }
    buf.set(value, loaded)
    loaded += value.length
    if (!counted && loaded - last > 1 << 20) { last = loaded; post({ type: 'progress', model: id, loaded, total }) }
  }
  post({ type: 'progress', model: id, loaded, total: loaded })
  return loaded === buf.length ? buf : buf.subarray(0, loaded)
}

/**
 * Options that keep memory down: no memory arena or pre-planned buffers (they
 * hold on to the biggest size ever used), and no layout optimizations (they
 * make reordered copies of the weights).
 */
function sessionOptions(gpu: boolean): ort.InferenceSession.SessionOptions {
  return {
    executionProviders: [gpu ? 'webgpu' : 'wasm'],
    graphOptimizationLevel: 'extended',
    enableCpuMemArena: false,
    enableMemPattern: false,
  }
}

interface Loaded { id: CleanupModelId; session: ort.InferenceSession; device: CleanupDevice }
let loaded: Promise<Loaded> | null = null
/** Once WebGPU fails for a model, use WebAssembly for it from then on. */
const forceWasm = new Set<CleanupModelId>()

function load(id: CleanupModelId): Promise<Loaded> {
  if (loaded) {
    const current = loaded
    return current.then(async (l) => {
      if (l.id === id) return l
      await release()
      return load(id)
    }, () => { loaded = null; return load(id) })
  }
  loaded = (async () => {
    let bytes: Uint8Array | null = await modelBytes(id)
    post({ type: 'step', text: 'Starting the model' })
    // MI-GAN's pipeline has uint8 resizing steps that aren't on WebGPU; it's small, so WebAssembly is fine.
    const gpu = hasGpu && id === 'lama' && !forceWasm.has(id)
    let session: ort.InferenceSession
    let device: CleanupDevice = { kind: gpu ? 'webgpu' : 'wasm' }
    try {
      session = await ort.InferenceSession.create(bytes, sessionOptions(gpu))
    } catch (err) {
      if (!gpu) throw err
      console.warn('Clean-up model could not start on WebGPU; using WebAssembly', err)
      forceWasm.add(id)
      device = { kind: 'wasm' }
      session = await ort.InferenceSession.create(bytes, sessionOptions(false))
    }
    // The runtime has its own copy now: let this one go before the model runs.
    bytes = null
    post({ type: 'ready', model: id, device })
    return { id, session, device }
  })()
  loaded.catch(() => { loaded = null })
  return loaded
}

async function release() {
  const l = loaded
  loaded = null
  if (!l) return
  try { await (await l).session.release() } catch { /* ignore */ }
}

function inputName(s: ort.InferenceSession, hint: string, fallback: number): string {
  return s.inputNames.find((n) => n.toLowerCase().includes(hint)) ?? s.inputNames[fallback]
}

function inpainter(l: Loaded): Inpainter {
  const { session } = l
  if (l.id === 'lama') {
    return (image, hole) => lamaInpaint(image, hole, async (img, mask) => {
      const feeds = {
        [inputName(session, 'image', 0)]: new ort.Tensor('float32', img, [1, 3, 512, 512]),
        [inputName(session, 'mask', 1)]: new ort.Tensor('float32', mask, [1, 1, 512, 512]),
      }
      const out = await session.run(feeds)
      const t = out[session.outputNames[0]]
      if (t.type !== 'float32') throw new Error(`Unexpected model output (${t.type}).`)
      const copy = (t.data as Float32Array).slice()
      t.dispose?.()
      return copy
    })
  }
  return async (image: Rgba, hole: Uint8Array) => {
    const { width: w, height: h } = image
    const keep = new Uint8Array(w * h)
    for (let i = 0; i < keep.length; i++) keep[i] = hole[i] ? 0 : 255
    const out = await session.run({
      [inputName(session, 'image', 0)]: new ort.Tensor('uint8', toChwBytes(image), [1, 3, h, w]),
      [inputName(session, 'mask', 1)]: new ort.Tensor('uint8', keep, [1, 1, h, w]),
    })
    const t = out[session.outputNames[0]]
    const d = t.data as Uint8Array
    const [, , oh, ow] = t.dims as number[]
    if (oh !== h || ow !== w) throw new Error('The model returned the wrong size.')
    const n = w * h, data = new Uint8ClampedArray(n * 4)
    for (let i = 0; i < n; i++) {
      data[i * 4] = d[i]; data[i * 4 + 1] = d[n + i]; data[i * 4 + 2] = d[2 * n + i]; data[i * 4 + 3] = 255
    }
    t.dispose?.()
    return { width: w, height: h, data }
  }
}

async function remove(req: Extract<CleanupRequest, { type: 'remove' }>): Promise<RemoveResult> {
  let l = await load(req.model)
  post({ type: 'step', text: 'Filling in' })
  const t0 = performance.now()
  const photo = { width: req.width, height: req.height, data: req.photo }
  let patch
  try {
    patch = await removeArea(photo, req.mask, inpainter(l))
  } catch (err) {
    // A bad answer or a crash on the graphics chip: try once more on the CPU.
    if (l.device.kind !== 'webgpu') throw err
    console.warn('Clean-up failed on WebGPU; retrying with WebAssembly', err)
    forceWasm.add(req.model)
    await release()
    l = await load(req.model)
    patch = await removeArea(photo, req.mask, inpainter(l))
  }
  const ms = Math.round(performance.now() - t0)
  return {
    patch: patch && { x: patch.x, y: patch.y, width: patch.image.width, height: patch.image.height, data: patch.image.data },
    device: l.device,
    ms,
  }
}

self.onmessage = async (ev: MessageEvent<CleanupRequest>) => {
  const req = ev.data
  try {
    if (req.type === 'remove') {
      const r = await remove(req)
      post({ type: 'result', id: req.id, result: r }, r.patch ? [r.patch.data.buffer] : [])
    } else {
      await release()
      post({ type: 'result', id: req.id, result: null })
    }
  } catch (err) {
    console.error(err)
    post({ type: 'error', id: req.id, error: err instanceof Error ? err.message : String(err) })
  }
}
