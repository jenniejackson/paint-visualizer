/**
 * Turns Segment Anything's low-resolution mask logits into a full-size mask
 * that follows the photo's edges. Pure, so it runs in the ML worker and tests.
 */
import { probToMask, refineProb, resizeFloat, toGray } from '../mask/refine'

export interface SelectMaskInput {
  /** pred_masks logits for the chosen mask, size × size (256 for SAM), covering the padded 1024² input. */
  logits: Float32Array
  size: number
  /** The image as the model saw it after resizing (before padding), e.g. 1024 × 768. */
  reshapedW: number
  reshapedH: number
  /** Photo at medium size (the same one the embeddings were made from), RGBA. */
  mid: ArrayLike<number>
  mw: number
  mh: number
  width: number
  height: number
}

export function selectionMask(input: SelectMaskInput): Uint8Array {
  const { logits, size, reshapedW, reshapedH, mid, mw, mh, width, height } = input
  // Crop away the padding (SAM pads the resized image at the right and bottom).
  const scale = size / 1024
  const cw = Math.max(1, Math.round(reshapedW * scale)), ch = Math.max(1, Math.round(reshapedH * scale))
  const crop = new Float32Array(cw * ch)
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) crop[y * cw + x] = logits[y * size + x]
  const up = resizeFloat(crop, cw, ch, mw, mh)
  for (let i = 0; i < up.length; i++) up[i] = 1 / (1 + Math.exp(-up[i]))
  const r = Math.max(2, Math.round(Math.max(mw, mh) / 256))
  const refined = refineProb(toGray(mid, mw, mh), up, mw, mh, r, 1e-3)
  return probToMask(refined, mw, mh, width, height, 5)
}

/** Index of the best of SAM's candidate masks (highest predicted IoU). */
export function bestMask(scores: ArrayLike<number>): number {
  let best = 0
  for (let i = 1; i < scores.length; i++) if (scores[i] > scores[best]) best = i
  return best
}
