/**
 * Worker for the detection test page: SegFormer-B5 names things, Segment
 * Anything 2.1 (tiny) outlines them, `analyzeSharp` puts the two together.
 * Models are loaded one at a time and freed after use, to fit in an iPad's memory.
 */
import { env, Sam2Model, SegformerForSemanticSegmentation, Tensor, type ProgressInfo } from '@huggingface/transformers'
import { classProbability, groupProbabilities, MIRROR_CLASS } from '../ml/analyze'
import { analyzeSharp, coarseToFine, Coverage, keepCandidate, type SamCandidate } from '../ml/sharp'
import { resizeFloat } from '../mask/refine'
import { NAME_MODEL, OUTLINE_MODEL, type LabMessage, type LabRun } from './protocol'

env.allowLocalModels = false
env.useBrowserCache = true

const post = (msg: LabMessage, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer)

async function gpuInfo(): Promise<{ gpu: boolean; f16: boolean }> {
  try {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu
    const adapter = gpu ? await gpu.requestAdapter() : null
    if (adapter) return { gpu: true, f16: adapter.features.has('shader-f16') }
  } catch { /* no WebGPU */ }
  return { gpu: false, f16: false }
}

function progress(model: 'names' | 'outlines') {
  const files = new Map<string, { loaded: number; total: number }>()
  return (p: ProgressInfo) => {
    if (p.status !== 'progress') return
    files.set(p.file, { loaded: p.loaded, total: p.total })
    let loaded = 0, total = 0
    for (const f of files.values()) { loaded += f.loaded; total += f.total }
    post({ type: 'progress', model, loaded, total })
  }
}

const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225]
function pixelValues(rgba: Uint8ClampedArray, w: number, h: number): Tensor {
  const n = w * h
  const data = new Float32Array(3 * n)
  for (let i = 0, j = 0; i < n; i++, j += 4) for (let c = 0; c < 3; c++) data[c * n + i] = (rgba[j + c] / 255 - MEAN[c]) / STD[c]
  return new Tensor('float32', data, [1, 3, h, w])
}

let t0 = 0
const stage = (name: string, detail?: string) => {
  const now = performance.now()
  post({ type: 'stage', stage: name, ms: now - t0, detail })
  t0 = now
}

async function names(req: LabRun, dev: { gpu: boolean; f16: boolean }) {
  const load = (gpu: boolean) => SegformerForSemanticSegmentation.from_pretrained(NAME_MODEL, {
    device: gpu ? 'webgpu' : 'wasm', dtype: gpu ? 'fp16' : 'q8', progress_callback: progress('names'),
  })
  let gpu = dev.gpu && dev.f16
  let model: Awaited<ReturnType<typeof load>>
  try { model = await load(gpu) } catch (err) {
    if (!gpu) throw err
    console.warn('SegFormer-B5 on WebGPU failed; using WebAssembly', err)
    gpu = false
    model = await load(false)
  }
  post({ type: 'device', model: 'names', device: gpu ? 'WebGPU' : 'WebAssembly' })
  stage('Load room model (SegFormer-B5)')
  const out = await model({ pixel_values: pixelValues(req.input, req.iw, req.ih) }) as { logits: Tensor }
  const [, numClasses, lh, lw] = out.logits.dims as number[]
  const logits = out.logits.to('float32').data as Float32Array
  await model.dispose()
  const probs = groupProbabilities(logits, numClasses, lw * lh).map((p) => resizeFloat(p, lw, lh, req.mw, req.mh))
  const mirror = resizeFloat(classProbability(logits, numClasses, lw * lh, MIRROR_CLASS), lw, lh, req.mw, req.mh)
  stage('Name everything in the photo')
  return { probs, mirror }
}

async function outlines(req: LabRun, dev: { gpu: boolean; f16: boolean }): Promise<{ cands: SamCandidate[]; total: number }> {
  // The image encoder runs once; the small decoder runs once per point, so it goes on the graphics chip too when it can.
  const load = (gpu: boolean, gpuDecoder: boolean) => Sam2Model.from_pretrained(OUTLINE_MODEL, {
    device: gpu ? { vision_encoder: 'webgpu', prompt_encoder_mask_decoder: gpuDecoder ? 'webgpu' : 'wasm' } : 'wasm',
    dtype: { vision_encoder: gpu ? (dev.f16 ? 'fp16' : 'fp32') : 'q8', prompt_encoder_mask_decoder: 'fp32' },
    use_external_data_format: true,
    progress_callback: progress('outlines'),
  } as never) as Promise<Sam2Model>
  let gpu = dev.gpu, gpuDecoder = dev.gpu
  let model: Sam2Model
  try { model = await load(gpu, gpuDecoder) } catch (err) {
    if (!gpu) throw err
    console.warn('Segment Anything 2 on WebGPU failed; trying the decoder on WebAssembly', err)
    gpuDecoder = false
    try { model = await load(true, false) } catch (err2) {
      console.warn('Segment Anything 2 on WebGPU failed; using WebAssembly', err2)
      gpu = false
      model = await load(false, false)
    }
  }
  const where = () => (gpu ? (gpuDecoder ? 'WebGPU' : 'WebGPU (image) + WebAssembly (outlines)') : 'WebAssembly')
  post({ type: 'device', model: 'outlines', device: where() })
  stage('Load outline model (Segment Anything 2.1)')
  const emb = await model.get_image_embeddings({ pixel_values: pixelValues(req.square, 1024, 1024) })
  stage('Study the photo (image encoder)')
  const points = coarseToFine(req.grid)
  const coverage = new Coverage()
  const cands: SamCandidate[] = []
  let total = 0, asked = 0
  const decode = async (x: number, y: number) => {
    // This export of the decoder takes one prompt per call.
    const out = await model({
      ...emb,
      input_points: new Tensor('float32', new Float32Array([x * 1024, y * 1024]), [1, 1, 1, 2]),
      input_labels: new Tensor('int64', new BigInt64Array([1n]), [1, 1, 1]),
    } as never) as { pred_masks: Tensor; iou_scores: Tensor; object_score_logits?: Tensor }
    return out
  }
  for (let s = 0; s < points.length; s++) {
    const [x, y] = points[s]
    if (s % 20 === 0) post({ type: 'working', text: `Outlining: ${s} of ${points.length} points (${asked} needed so far)` })
    if (coverage.covers(x, y)) continue
    asked++
    let out: Awaited<ReturnType<typeof decode>>
    try {
      out = await decode(x, y)
    } catch (err) {
      if (!gpuDecoder) throw err
      // The decoder didn't work on the graphics chip: reload it on WebAssembly and carry on.
      console.warn('Outline decoder failed on WebGPU; switching to WebAssembly', err)
      gpuDecoder = false
      await model.dispose()
      model = await load(gpu, false)
      for (const t of Object.values(emb)) (t as Tensor).dispose?.()
      Object.assign(emb, await model.get_image_embeddings({ pixel_values: pixelValues(req.square, 1024, 1024) }))
      post({ type: 'device', model: 'outlines', device: where() })
      out = await decode(x, y)
    }
    const dims = out.pred_masks.dims as number[]
    const size = dims[dims.length - 1], perPoint = dims[dims.length - 3]
    const masks = out.pred_masks.to('float32').data as Float32Array
    const scores = out.iou_scores.to('float32').data as Float32Array
    const objects = out.object_score_logits ? out.object_score_logits.to('float32').data as Float32Array : null
    if (objects && objects[0] < 0) continue
    for (let m = 0; m < perPoint; m++) {
      const c: SamCandidate = { logits: masks.subarray(m * size * size, (m + 1) * size * size), size, score: scores[m] }
      total++
      if (!keepCandidate(c)) continue
      coverage.mark(c)
      // Keep only the ones worth using, shrunk to a byte per pixel (an iPad has little memory to spare).
      const q = new Int8Array(size * size)
      for (let i = 0; i < q.length; i++) q[i] = Math.max(-127, Math.min(127, Math.round(c.logits[i] * 10)))
      cands.push({ logits: q, size, score: c.score, checked: true })
    }
  }
  stage('Outline everything (prompt decoder)', `${asked} of ${points.length} points needed, ${cands.length} of ${total} outlines kept`)
  for (const t of Object.values(emb)) (t as Tensor).dispose?.()
  await model.dispose()
  return { cands, total }
}

self.onmessage = async (ev: MessageEvent<LabRun>) => {
  const req = ev.data
  try {
    t0 = performance.now()
    const dev = await gpuInfo()
    const { probs, mirror } = await names(req, dev)
    const { cands: candidates, total } = await outlines(req, dev)
    const r = analyzeSharp({ probs, mirror, mid: req.mid, mw: req.mw, mh: req.mh, width: req.mw, height: req.mh, candidates, keepPieces: true })
    stage('Put outlines and names together')
    const regions = r.regions.map((g) => ({ kind: g.kind, area: g.area, mask: g.mask }))
    post({ type: 'result', regions, trim: r.trim, pieces: r.pieces, pieceMap: r.pieceMap!, kept: r.kept, candidates: total },
      [...regions.map((g) => g.mask.buffer), r.pieceMap!.buffer])
  } catch (err) {
    console.error(err)
    post({ type: 'error', error: err instanceof Error ? err.message : String(err) })
  }
}
