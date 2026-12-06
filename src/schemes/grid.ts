/** Grid gap and caption height, in CSS pixels (see .synced-panes in schemes.css). */
export const GAP = 8
export const CAPTION = 32

/**
 * Columns that make each picture biggest for this many panes in a box of
 * this size, e.g. three across on a wide desktop window, 2 × 2 on an iPad.
 */
export function bestColumns(n: number, width: number, height: number, aspect: number): number {
  let best = 1, bestSize = -1
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols)
    const cellW = (width - GAP * (cols - 1)) / cols
    const cellH = (height - GAP * (rows - 1)) / rows - CAPTION
    const picW = Math.min(cellW, cellH * aspect)
    if (picW > bestSize + 1) { best = cols; bestSize = picW }
  }
  return best
}
