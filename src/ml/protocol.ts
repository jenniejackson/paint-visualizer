/** Messages between the app and the ML worker, and the models it uses. */
import type { RegionKind } from './regions'
import type { TrimResult } from './analyze'

/**
 * Detection names things with SegFormer-B5 fine-tuned on ADE20K (150 indoor/outdoor classes) at 640 px:
 * ~172 MB on WebGPU (fp16), ~90 MB otherwise (8-bit).
 */
export const SEGMENT_MODEL = 'Xenova/segformer-b5-finetuned-ade-640-640'
/**
 * ...and outlines them with Segment Anything 2.1 (tiny): ~67 MB image encoder on WebGPU (fp16; ~53 MB 8-bit
 * otherwise) plus a ~21 MB prompt decoder.
 */
export const OUTLINE_MODEL = 'onnx-community/sam2.1-hiera-tiny-ONNX'
/** SlimSAM: a pruned Segment Anything, ~40 MB. */
export const SELECT_MODEL = 'Xenova/slimsam-77-uniform'

export type ModelName = 'segment' | 'select'
export interface MlDevice { kind: 'webgpu' | 'wasm'; f16: boolean }

export interface SelectPoint { x: number; y: number; positive: boolean }

export type MlRequest =
  | {
    type: 'segment'; id: number
    /** Naming model input: the photo scaled so its short side is ~640. */
    input: Uint8ClampedArray; iw: number; ih: number
    /** Outline model input: the photo stretched to 1024 × 1024. */
    square: Uint8ClampedArray
    /** Medium-size photo (long side ≤ 1024) for edge refinement. */
    mid: Uint8ClampedArray; mw: number; mh: number
    width: number; height: number
  }
  | { type: 'select:image'; id: number; key: string; mid: Uint8ClampedArray; mw: number; mh: number; width: number; height: number }
  | { type: 'select:decode'; id: number; key: string; points: SelectPoint[] }
  | { type: 'select:release'; id: number }

export interface SegmentResult {
  regions: { kind: RegionKind; area: number; mask: Uint8Array }[]
  trim: TrimResult
  device: MlDevice
  /** Outlined pieces (ids, -1 = none) at the medium size, for tap-to-fix. Missing if outlining wasn't possible. */
  pieces?: { width: number; height: number; data: Int32Array }
}
export interface DecodeResult { mask: Uint8Array; score: number }

export type MlResponse =
  | { type: 'result'; id: number; result: unknown }
  | { type: 'error'; id: number; error: string }
  | { type: 'progress'; model: ModelName; loaded: number; total: number }
  | { type: 'ready'; model: ModelName; device: MlDevice }
  /** What a long-running request is doing now, e.g. "Outlining (120 of 400)". */
  | { type: 'step'; model: ModelName; text: string }
