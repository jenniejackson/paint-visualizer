/**
 * In-browser models, run off the main thread with Transformers.js:
 * - Detection: SegFormer-B5 (ADE20K) names things, Segment Anything 2.1
 *   outlines them (see sharp.ts); walls, ceiling, doors and more are suggested.
 * - SlimSAM (Segment Anything) for tap-to-select.
 *
 * Uses WebGPU when the device has it, otherwise WebAssembly (slower). Model
 * files are downloaded on first use and kept in the browser's cache.
 */
import { AutoProcessor, env, RawImage, SamModel, SegformerForSemanticSegmentation, Tensor, type ProgressInfo } from '@huggingface/transformers'
import { analyze, classProbability, groupProbabilities, MIRROR_CLASS } from './analyze'
import { analyzeSharp } from './sharp'
import { outlinePhoto } from './outlines'
import { resizeFloat } from '../mask/refine'
import { bestMask, selectionMask } from './selectMask'
import { SEGMENT_MODEL, SELECT_MODEL, type MlDevice, type MlRequest, type MlResponse, type ModelName } from './protocol'

env.allowLocalModels = false
env.useBrowserCache = true

const post = (msg: MlResponse, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer)

// ----- device ---------------------------------------------------------------

let devicePromise: Promise<MlDevice> | null = null
function detectDevice(): Promise<MlDevice> {
  devicePromise ??= (async (): Promise<MlDevice> => {
    try {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu
      const adapter = gpu ? await gpu.requestAdapter() : null
      if (adapter) return { kind: 'webgpu', f16: adapter.features.has('shader-f16') }
    } catch {
      /* fall through */
    }
    return { kind: 'wasm', f16: false }
  })()
  return devicePromise
}

/** Once WebGPU fails for a model, use WebAssembly for it from then on. */
const forceWasm = new Set<ModelName>()

function progressFor(model: ModelName, files = new Map<string, { loaded: number; total: number }>()) {
  return (p: ProgressInfo) => {
    if (p.status === 'progress') {
      files.set(p.file, { loaded: p.loaded, total: p.total })
      let loaded = 0, total = 0
      for (const f of files.values()) { loaded += f.loaded; total += f.total }
      post({ type: 'progress', model, loaded, total })
    }
  }
}

// ----- SegFormer ------------------------------------------------------------

/** Detection downloads two models; progress covers both. */
const segmentFiles = new Map<string, { loaded: number; total: number }>()
const segmentProgress = progressFor('segment', segmentFiles)
const step = (text: string) => post({ type: 'step', model: 'segment', text })
/** Prompt points: a 20 × 20 grid (most are skipped, being inside an outline already found). */
const OUTLINE_GRID = 20

type SegModel = Awaited<ReturnType<typeof SegformerForSemanticSegmentation.from_pretrained>>
let segModel: Promise<{ model: SegModel; device: MlDevice }> | null = null
let segIdle: ReturnType<typeof setTimeout> | undefined

function loadSegment() {
  segModel ??= (async () => {
    const dev = await detectDevice()
    const load = (gpu: boolean) => SegformerForSemanticSegmentation.from_pretrained(SEGMENT_MODEL, {
      device: gpu ? 'webgpu' : 'wasm',
      dtype: gpu ? 'fp16' : 'q8',
      progress_callback: segmentProgress,
    })
    let gpu = dev.kind === 'webgpu' && dev.f16 && !forceWasm.has('segment')
    let model: SegModel
    try {
      model = await load(gpu)
    } catch (err) {
      if (!gpu) throw err
      console.warn('SegFormer could not start on WebGPU; using WebAssembly', err)
      forceWasm.add('segment')
      gpu = false
      model = await load(false)
    }
    const device: MlDevice = gpu ? dev : { kind: 'wasm', f16: false }
    post({ type: 'ready', model: 'segment', device })
    return { model, device }
  })()
  segModel.catch(() => { segModel = null })
  return segModel
}

const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225]

function pixelValues(rgba: Uint8ClampedArray, w: number, h: number): Tensor {
  const n = w * h
  const data = new Float32Array(3 * n)
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    for (let c = 0; c < 3; c++) data[c * n + i] = (rgba[j + c] / 255 - MEAN[c]) / STD[c]
  }
  return new Tensor('float32', data, [1, 3, h, w])
}

async function runSegment(req: Extract<MlRequest, { type: 'segment' }>) {
  clearTimeout(segIdle)
  step('Naming what’s in the photo')
  let loaded = await loadSegment()
  let out: { logits: Tensor }
  try {
    out = await loaded.model({ pixel_values: pixelValues(req.input, req.iw, req.ih) })
  } catch (err) {
    if (loaded.device.kind !== 'webgpu') throw err
    console.warn('SegFormer failed on WebGPU; retrying with WebAssembly', err)
    forceWasm.add('segment')
    await disposeSegment()
    loaded = await loadSegment()
    out = await loaded.model({ pixel_values: pixelValues(req.input, req.iw, req.ih) })
  }
  const [, numClasses, lh, lw] = out.logits.dims as number[]
  // fp16 models (WebGPU) return half floats.
  const logits = out.logits.to('float32').data as Float32Array
  out.logits.dispose?.()
  // The naming model is big and only needed once per photo: free it before outlining.
  await disposeSegment()

  // Outline with Segment Anything; if that isn't possible on this device, use the naming model's own (rougher) edges.
  try {
    const dev = await detectDevice()
    const r = await outlinePhoto(req.square, {
      gpu: dev.kind === 'webgpu' && !forceWasm.has('segment'), f16: dev.f16, grid: OUTLINE_GRID,
      progress: segmentProgress, onStep: step,
    })
    step('Putting it together')
    const probs = groupProbabilities(logits, numClasses, lw * lh).map((p) => resizeFloat(p, lw, lh, req.mw, req.mh))
    const mirror = resizeFloat(classProbability(logits, numClasses, lw * lh, MIRROR_CLASS), lw, lh, req.mw, req.mh)
    const result = analyzeSharp({ probs, mirror, mid: req.mid, mw: req.mw, mh: req.mh, width: req.width, height: req.height, candidates: r.candidates, keepPieces: true })
    return { result, pieces: { width: req.mw, height: req.mh, data: result.pieceMap! }, device: loaded.device }
  } catch (err) {
    console.warn('Outlining failed; using the room model’s own edges', err)
    step('Putting it together')
    const result = analyze({ logits, numClasses, lw, lh, mid: req.mid, mw: req.mw, mh: req.mh, width: req.width, height: req.height })
    return { result, pieces: undefined, device: loaded.device }
  }
}

async function disposeSegment() {
  const m = segModel
  segModel = null
  if (!m) return
  try { await (await m).model.dispose() } catch { /* ignore */ }
}

// ----- SAM ------------------------------------------------------------------

type Sam = { model: SamModel; processor: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>>; device: MlDevice }
let samModel: Promise<Sam> | null = null

function loadSelect() {
  samModel ??= (async () => {
    const dev = await detectDevice()
    const progress_callback = progressFor('select')
    const load = (gpu: boolean) => SamModel.from_pretrained(SELECT_MODEL, {
      // The image encoder is the heavy part; the small prompt decoder runs on the CPU, where it's fast and exact.
      device: gpu ? { vision_encoder: 'webgpu', prompt_encoder_mask_decoder: 'wasm' } : 'wasm',
      dtype: { vision_encoder: gpu && dev.f16 ? 'fp16' : 'fp32', prompt_encoder_mask_decoder: 'fp32' },
      progress_callback,
    }) as Promise<SamModel>
    const processor = AutoProcessor.from_pretrained(SELECT_MODEL, { progress_callback })
    let gpu = dev.kind === 'webgpu' && !forceWasm.has('select')
    let model: SamModel
    try {
      model = await load(gpu)
    } catch (err) {
      if (!gpu) throw err
      console.warn('Segment Anything could not start on WebGPU; using WebAssembly', err)
      forceWasm.add('select')
      gpu = false
      model = await load(false)
    }
    const device: MlDevice = gpu ? dev : { kind: 'wasm', f16: false }
    post({ type: 'ready', model: 'select', device })
    return { model, processor: await processor, device }
  })()
  samModel.catch(() => { samModel = null })
  return samModel
}

interface Embedded {
  key: string
  embeddings: Record<string, Tensor>
  reshaped: [number, number]
  original: [number, number]
  mid: Uint8ClampedArray
  mw: number
  mh: number
  width: number
  height: number
}
let embedded: Embedded | null = null

async function embed(req: Extract<MlRequest, { type: 'select:image' }>) {
  if (embedded?.key === req.key) return
  releaseEmbedding()
  let sam = await loadSelect()
  const image = new RawImage(req.mid, req.mw, req.mh, 4).rgb()
  const run = async (s: Sam) => {
    const inputs = await (s.processor as unknown as (img: RawImage) => Promise<Record<string, Tensor & { tolist?: () => unknown }>>)(image)
    const embeddings = await s.model.get_image_embeddings(inputs as unknown as { pixel_values: Tensor })
    const reshaped = (inputs.reshaped_input_sizes as unknown as number[][])[0] as [number, number]
    const original = (inputs.original_sizes as unknown as number[][])[0] as [number, number]
    return { embeddings: embeddings as unknown as Record<string, Tensor>, reshaped, original }
  }
  let r: Awaited<ReturnType<typeof run>>
  try {
    r = await run(sam)
  } catch (err) {
    if (sam.device.kind !== 'webgpu') throw err
    console.warn('Segment Anything failed on WebGPU; retrying with WebAssembly', err)
    forceWasm.add('select')
    samModel = null
    sam = await loadSelect()
    r = await run(sam)
  }
  embedded = { key: req.key, ...r, mid: req.mid, mw: req.mw, mh: req.mh, width: req.width, height: req.height }
}

function releaseEmbedding() {
  if (!embedded) return
  for (const t of Object.values(embedded.embeddings)) t.dispose?.()
  embedded = null
}

async function decode(req: Extract<MlRequest, { type: 'select:decode' }>) {
  const e = embedded
  if (!e || e.key !== req.key) throw new Error('The photo isn’t ready for selecting yet.')
  const sam = await loadSelect()
  const [rh, rw] = e.reshaped
  const sx = rw / e.width, sy = rh / e.height
  const n = req.points.length
  const pts = new Float32Array(n * 2), labels = new BigInt64Array(n)
  req.points.forEach((p, i) => {
    pts[i * 2] = p.x * sx
    pts[i * 2 + 1] = p.y * sy
    labels[i] = BigInt(p.positive ? 1 : 0)
  })
  const out = await sam.model({
    ...e.embeddings,
    input_points: new Tensor('float32', pts, [1, 1, n, 2]),
    input_labels: new Tensor('int64', labels, [1, 1, n]),
  } as never) as { pred_masks: Tensor; iou_scores: Tensor }
  const scores = out.iou_scores.to('float32').data as Float32Array
  const k = bestMask(scores)
  const dims = out.pred_masks.dims as number[]
  const size = dims[dims.length - 1]
  const all = out.pred_masks.to('float32').data as Float32Array
  const logits = all.slice(k * size * size, (k + 1) * size * size)
  const mask = selectionMask({ logits, size, reshapedW: rw, reshapedH: rh, mid: e.mid, mw: e.mw, mh: e.mh, width: e.width, height: e.height })
  return { mask, score: scores[k] }
}

// ----- messages -------------------------------------------------------------

self.onmessage = async (ev: MessageEvent<MlRequest>) => {
  const req = ev.data
  try {
    switch (req.type) {
      case 'segment': {
        const { result, pieces, device } = await runSegment(req)
        const regions = result.regions.map((r) => ({ kind: r.kind, area: r.area, mask: r.mask }))
        post({ type: 'result', id: req.id, result: { regions, trim: result.trim, device, pieces } },
          [...regions.map((r) => r.mask.buffer), ...(pieces ? [pieces.data.buffer] : [])])
        break
      }
      case 'select:image':
        await embed(req)
        post({ type: 'result', id: req.id, result: { device: (await loadSelect()).device } })
        break
      case 'select:decode': {
        const r = await decode(req)
        post({ type: 'result', id: req.id, result: r }, [r.mask.buffer])
        break
      }
      case 'select:release':
        releaseEmbedding()
        post({ type: 'result', id: req.id, result: null })
        break
    }
  } catch (err) {
    console.error(err)
    post({ type: 'error', id: req.id, error: err instanceof Error ? err.message : String(err) })
  }
}
