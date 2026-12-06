/**
 * Segment Anything 2.1 (tiny) in a worker: outlines everything in a photo by
 * prompting it with a grid of points (coarse to fine, skipping points already
 * well inside an outline). Used by detection and by the test page (lab.html).
 */
import { Sam2Model, Tensor, type ProgressInfo } from '@huggingface/transformers'
import { coarseToFine, Coverage, keepCandidate, type SamCandidate } from './sharp'
import { OUTLINE_MODEL } from './protocol'

const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225]
export function pixelValues(rgba: Uint8ClampedArray, w: number, h: number): Tensor {
  const n = w * h
  const data = new Float32Array(3 * n)
  for (let i = 0, j = 0; i < n; i++, j += 4) for (let c = 0; c < 3; c++) data[c * n + i] = (rgba[j + c] / 255 - MEAN[c]) / STD[c]
  return new Tensor('float32', data, [1, 3, h, w])
}

export interface OutlineOptions {
  gpu: boolean
  f16: boolean
  grid: number
  progress: (p: ProgressInfo) => void
  /** Called with a short description of the current step. */
  onStep?: (text: string) => void
  /** Called once it's known what the model runs on. */
  onDevice?: (where: string) => void
}

export interface Outlines { candidates: SamCandidate[]; total: number; asked: number; points: number; where: string }

/** Loads the model, outlines the photo (`square`: the photo stretched to 1024 × 1024, RGBA) and frees the model. */
export async function outlinePhoto(square: Uint8ClampedArray, o: OutlineOptions): Promise<Outlines> {
  // The image encoder runs once; the small decoder once per point, so it goes on the graphics chip too when it can.
  const load = (gpu: boolean, gpuDecoder: boolean) => Sam2Model.from_pretrained(OUTLINE_MODEL, {
    device: gpu ? { vision_encoder: 'webgpu', prompt_encoder_mask_decoder: gpuDecoder ? 'webgpu' : 'wasm' } : 'wasm',
    dtype: { vision_encoder: gpu ? (o.f16 ? 'fp16' : 'fp32') : 'q8', prompt_encoder_mask_decoder: 'fp32' },
    use_external_data_format: true,
    progress_callback: o.progress,
  } as never) as Promise<Sam2Model>
  let gpu = o.gpu, gpuDecoder = o.gpu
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
  o.onDevice?.(where())
  try {
    o.onStep?.('Studying the photo')
    let emb = await model.get_image_embeddings({ pixel_values: pixelValues(square, 1024, 1024) }) as Record<string, Tensor>
    const points = coarseToFine(o.grid)
    const coverage = new Coverage()
    const candidates: SamCandidate[] = []
    let total = 0, asked = 0
    // This export of the decoder takes one prompt per call.
    const decode = async (x: number, y: number) => await model({
      ...emb,
      input_points: new Tensor('float32', new Float32Array([x * 1024, y * 1024]), [1, 1, 1, 2]),
      input_labels: new Tensor('int64', new BigInt64Array([1n]), [1, 1, 1]),
    } as never) as { pred_masks: Tensor; iou_scores: Tensor; object_score_logits?: Tensor }
    for (let s = 0; s < points.length; s++) {
      const [x, y] = points[s]
      if (s % 20 === 0) o.onStep?.(`Outlining (${Math.round((s / points.length) * 100)}%)`)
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
        for (const t of Object.values(emb)) t.dispose?.()
        await model.dispose()
        model = await load(gpu, false)
        emb = await model.get_image_embeddings({ pixel_values: pixelValues(square, 1024, 1024) }) as Record<string, Tensor>
        o.onDevice?.(where())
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
        candidates.push({ logits: q, size, score: c.score, checked: true })
      }
    }
    for (const t of Object.values(emb)) t.dispose?.()
    return { candidates, total, asked, points: points.length, where: where() }
  } finally {
    await model.dispose()
  }
}
