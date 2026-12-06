/** Messages between the detection test page and its worker. */
import type { RegionKind } from '../ml/regions'
import type { TrimResult } from '../ml/analyze'

/** SegFormer-B5 fine-tuned on ADE20K at 640 px: the largest SegFormer. ~172 MB with WebGPU (fp16), ~90 MB otherwise (8-bit). */
export const NAME_MODEL = 'Xenova/segformer-b5-finetuned-ade-640-640'
/** Segment Anything 2.1, tiny: ~67 MB image encoder with WebGPU (fp16, ~53 MB 8-bit otherwise) + ~21 MB prompt decoder. */
export const OUTLINE_MODEL = 'onnx-community/sam2.1-hiera-tiny-ONNX'

export interface LabRun {
  type: 'run'
  /** SegFormer input (short side 640). */
  input: Uint8ClampedArray; iw: number; ih: number
  /** The photo at medium size (long side 1024): results come back at this size. */
  mid: Uint8ClampedArray; mw: number; mh: number
  /** The photo stretched to 1024 × 1024 for Segment Anything. */
  square: Uint8ClampedArray
  /** Prompt grid: grid × grid points. */
  grid: number
}

export interface LabRegion { kind: RegionKind; area: number; mask: Uint8Array }

export type LabMessage =
  | { type: 'progress'; model: 'names' | 'outlines'; loaded: number; total: number }
  | { type: 'stage'; stage: string; ms: number; detail?: string }
  | { type: 'device'; model: 'names' | 'outlines'; device: string }
  | { type: 'result'; regions: LabRegion[]; trim: TrimResult; pieces: number; pieceMap: Int32Array; kept: number; candidates: number }
  | { type: 'working'; text: string }
  | { type: 'error'; error: string }
