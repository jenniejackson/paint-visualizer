/**
 * Worker for the detection test page: SegFormer-B5 names things, Segment
 * Anything 2.1 (tiny) outlines them, `analyzeSharp` puts the two together.
 * Models are loaded one at a time and freed after use, to fit in an iPad's memory.
 */
import { env, SegformerForSemanticSegmentation, Tensor, type ProgressInfo } from '@huggingface/transformers'
import { classProbability, groupProbabilities, MIRROR_CLASS } from '../ml/analyze'
import { analyzeSharp, type SamCandidate } from '../ml/sharp'
import { outlinePhoto } from '../ml/outlines'
import { resizeFloat } from '../mask/refine'
import { NAME_MODEL, type LabMessage, type LabRun } from './protocol'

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
  let loaded = false
  const r = await outlinePhoto(req.square, {
    gpu: dev.gpu, f16: dev.f16, grid: req.grid, progress: progress('outlines'),
    onDevice: (where) => {
      post({ type: 'device', model: 'outlines', device: where })
      if (!loaded) { loaded = true; stage('Load outline model (Segment Anything 2.1)') }
    },
    onStep: (text) => post({ type: 'working', text }),
  })
  stage('Outline everything', `${r.asked} of ${r.points} points needed, ${r.candidates.length} of ${r.total} outlines kept`)
  return { cands: r.candidates, total: r.total }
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
