/** Messages between the app and the clean-up worker, and the models it can use. */

export type CleanupModelId = 'lama' | 'migan'

export interface CleanupModelInfo {
  id: CleanupModelId
  label: string
  /** Shown under the choice. */
  note: string
  url: string
  /** Download size in MB (for the UI before the download starts). */
  mb: number
}

/**
 * LaMa (big-lama, Places2), exported to ONNX at 512 × 512 by Carve
 * (Apache-2.0): image float32 [1,3,512,512] 0..1, mask float32 [1,1,512,512]
 * 1 = fill; output RGB [1,3,512,512].
 *
 * MI-GAN (Picsart, MIT), the official ONNX "pipeline" export: image uint8
 * [1,3,H,W], mask uint8 [1,1,H,W] 255 = keep, 0 = fill, any size (it crops
 * and resizes to 512 inside); output uint8 [1,3,H,W].
 */
export const CLEANUP_MODELS: Record<CleanupModelId, CleanupModelInfo> = {
  lama: {
    id: 'lama',
    label: 'Best quality',
    note: 'LaMa, 208 MB download. Slower, better on patterns like tile and wood.',
    url: 'https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx',
    mb: 208,
  },
  migan: {
    id: 'migan',
    label: 'Quick',
    note: 'MI-GAN, about 30 MB download. Faster, softer on patterns.',
    url: 'https://huggingface.co/andraniksargsyan/migan/resolve/main/migan_pipeline_v2.onnx',
    mb: 30,
  },
}

export interface CleanupDevice { kind: 'webgpu' | 'wasm' }

export type CleanupRequest =
  | {
    type: 'remove'; id: number; model: CleanupModelId
    /** The photo as it is now (earlier removals included), RGBA, not white-balanced. */
    photo: Uint8ClampedArray; width: number; height: number
    /** What to remove, photo-sized, 0..255. */
    mask: Uint8Array
  }
  | { type: 'release'; id: number }

export interface RemoveResult {
  /** Null if nothing was marked. */
  patch: { x: number; y: number; width: number; height: number; data: Uint8ClampedArray } | null
  device: CleanupDevice
  ms: number
}

export type CleanupResponse =
  | { type: 'result'; id: number; result: unknown }
  | { type: 'error'; id: number; error: string }
  | { type: 'progress'; model: CleanupModelId; loaded: number; total: number }
  | { type: 'ready'; model: CleanupModelId; device: CleanupDevice }
  | { type: 'step'; text: string }
