/** Messages between the app and the ML worker, and the models it uses. */
import type { RegionKind } from './regions'
import type { TrimResult } from './analyze'

/** SegFormer-B2 fine-tuned on ADE20K (150 indoor/outdoor classes). ~56 MB on WebGPU (fp16), ~29 MB otherwise (8-bit). */
export const SEGMENT_MODEL = 'Xenova/segformer-b2-finetuned-ade-512-512'
/** SlimSAM: a pruned Segment Anything, ~40 MB. */
export const SELECT_MODEL = 'Xenova/slimsam-77-uniform'

export type ModelName = 'segment' | 'select'
export interface MlDevice { kind: 'webgpu' | 'wasm'; f16: boolean }

export interface SelectPoint { x: number; y: number; positive: boolean }

export type MlRequest =
  | {
    type: 'segment'; id: number
    /** Model input: the photo scaled so its short side is ~512. */
    input: Uint8ClampedArray; iw: number; ih: number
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
}
export interface DecodeResult { mask: Uint8Array; score: number }

export type MlResponse =
  | { type: 'result'; id: number; result: unknown }
  | { type: 'error'; id: number; error: string }
  | { type: 'progress'; model: ModelName; loaded: number; total: number }
  | { type: 'ready'; model: ModelName; device: MlDevice }
