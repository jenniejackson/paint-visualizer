/** Size rules for the working copy all processing happens on. */

export const WORKING_LONG_EDGE = 2048
export const PANORAMA_LONG_EDGE = 4096
export const THUMB_LONG_EDGE = 320
/** Width/height ratio at or above which a photo is treated as a panorama. */
export const PANORAMA_RATIO = 2
/** iPad Safari refuses canvases above 16,777,216 pixels; stay under it. */
export const MAX_CANVAS_PIXELS = 16_000_000

export type PhotoKind = 'photo' | 'panorama'

export function classify(width: number, height: number): PhotoKind {
  const ratio = Math.max(width, height) / Math.min(width, height)
  return ratio >= PANORAMA_RATIO ? 'panorama' : 'photo'
}

/** Scale (w, h) down so the long edge is at most `longEdge`. Never upscales. */
export function fitLongEdge(width: number, height: number, longEdge: number): { width: number; height: number } {
  const scale = Math.min(1, longEdge / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

export function workingSize(width: number, height: number): { width: number; height: number; kind: PhotoKind } {
  const kind = classify(width, height)
  const size = fitLongEdge(width, height, kind === 'panorama' ? PANORAMA_LONG_EDGE : WORKING_LONG_EDGE)
  // Very long panoramas could still exceed the canvas limit on a short edge; guard anyway.
  if (size.width * size.height > MAX_CANVAS_PIXELS) {
    const s = Math.sqrt(MAX_CANVAS_PIXELS / (size.width * size.height))
    return { width: Math.floor(size.width * s), height: Math.floor(size.height * s), kind }
  }
  return { ...size, kind }
}

/**
 * Sizes for successive halving steps from (w, h) toward the target.
 * Halving repeatedly (rather than one big jump) avoids aliasing/moire on
 * fine textures like wallpaper, carpet and brick.
 */
export function halvingSteps(fromW: number, fromH: number, toW: number, toH: number): Array<{ width: number; height: number }> {
  const steps: Array<{ width: number; height: number }> = []
  let w = fromW, h = fromH
  while (w / 2 >= toW && h / 2 >= toH) {
    w = Math.round(w / 2)
    h = Math.round(h / 2)
    steps.push({ width: w, height: h })
  }
  const last = steps[steps.length - 1]
  if (!last || last.width !== toW || last.height !== toH) steps.push({ width: toW, height: toH })
  return steps
}
