/**
 * Saving a painted photo (or a comparison) as an image, with the colours
 * listed underneath. On the iPad this opens the share sheet (Save Image puts
 * it in Photos); elsewhere it downloads a JPEG.
 */

export interface LegendItem {
  /** Surface name, e.g. "Walls". */
  label: string
  name: string
  code: string
  hex: string
}

const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, Roboto, sans-serif'

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

/** Lay out legend items in rows; returns the height used. */
function drawLegend(ctx: CanvasRenderingContext2D, items: LegendItem[], x: number, y: number, width: number, unit: number, draw: boolean): number {
  const sw = Math.round(unit * 1.6)
  const gap = Math.round(unit * 0.8)
  const colW = Math.max(unit * 14, Math.min(width, unit * 20))
  const cols = Math.max(1, Math.floor((width + gap) / (colW + gap)))
  const rowH = sw + gap
  items.forEach((it, i) => {
    if (!draw) return
    const cx = x + (i % cols) * (colW + gap)
    const cy = y + Math.floor(i / cols) * rowH
    ctx.fillStyle = it.hex
    ctx.fillRect(cx, cy, sw, sw)
    ctx.strokeStyle = 'rgba(0,0,0,0.18)'
    ctx.lineWidth = Math.max(1, unit / 12)
    ctx.strokeRect(cx + 0.5, cy + 0.5, sw - 1, sw - 1)
    ctx.fillStyle = '#5c6064'
    ctx.font = `600 ${Math.round(unit * 0.62)}px ${FONT}`
    ctx.textBaseline = 'top'
    ctx.fillText(it.label.toUpperCase(), cx + sw + unit * 0.5, cy + unit * 0.05, colW - sw - unit * 0.5)
    ctx.fillStyle = '#1f2123'
    ctx.font = `500 ${Math.round(unit * 0.78)}px ${FONT}`
    ctx.fillText(`${it.name}  ${it.code}`, cx + sw + unit * 0.5, cy + unit * 0.8, colW - sw - unit * 0.5)
  })
  return items.length ? Math.ceil(items.length / cols) * rowH - gap : 0
}

/** A photo with a title and its colours listed below, on white. */
export function photoWithLegend(photo: HTMLCanvasElement, title: string, items: LegendItem[]): HTMLCanvasElement {
  const unit = Math.max(16, Math.round(photo.width / 60))
  const pad = unit
  const measure = canvas(1, 1).getContext('2d')!
  const legendH = drawLegend(measure, items, 0, 0, photo.width - pad * 2, unit, false)
  const titleH = Math.round(unit * 1.3)
  const footH = pad + titleH + (items.length ? unit * 0.6 + legendH : 0) + pad
  const out = canvas(photo.width, photo.height + footH)
  const ctx = out.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.drawImage(photo, 0, 0)
  ctx.fillStyle = '#1f2123'
  ctx.font = `600 ${Math.round(unit * 1.05)}px ${FONT}`
  ctx.textBaseline = 'top'
  ctx.fillText(title, pad, photo.height + pad, photo.width - pad * 2)
  drawLegend(ctx, items, pad, photo.height + pad + titleH + unit * 0.6, photo.width - pad * 2, unit, true)
  return out
}

/** Several labelled pictures in a grid (2 across), for saving a comparison. */
export function gridImage(cells: { image: HTMLCanvasElement; title: string; items: LegendItem[] }[]): HTMLCanvasElement {
  const parts = cells.map((c) => photoWithLegend(c.image, c.title, c.items))
  const cols = parts.length > 1 ? 2 : 1
  const rows = Math.ceil(parts.length / cols)
  const cellW = Math.max(...parts.map((p) => p.width))
  const rowHeights = Array.from({ length: rows }, (_, r) => Math.max(...parts.slice(r * cols, r * cols + cols).map((p) => p.height)))
  const gap = Math.round(cellW / 80)
  const out = canvas(cols * cellW + (cols + 1) * gap, rowHeights.reduce((a, b) => a + b, 0) + (rows + 1) * gap)
  const ctx = out.getContext('2d')!
  ctx.fillStyle = '#e9eaeb'
  ctx.fillRect(0, 0, out.width, out.height)
  let y = gap
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = parts[r * cols + c]
      if (p) ctx.drawImage(p, gap + c * (cellW + gap), y)
    }
    y += rowHeights[r] + gap
  }
  for (const p of parts) p.width = p.height = 0
  return out
}

/** "Living room - Soft greige.jpg" without characters that trouble file systems. */
export function fileName(...parts: string[]): string {
  return parts.filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]+/g, '').slice(0, 80).trim() + '.jpg'
}

/**
 * Save a canvas as a JPEG: the share sheet where the browser can share files
 * (iPad: Save Image), otherwise a download. Returns false if cancelled.
 */
export async function saveCanvas(c: HTMLCanvasElement, name: string): Promise<boolean> {
  const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/jpeg', 0.92))
  if (!blob) throw new Error('The image could not be made')
  const file = new File([blob], name, { type: 'image/jpeg' })
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: name.replace(/\.jpg$/, '') })
      return true
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return false
      console.warn('Sharing failed; downloading instead', err)
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return true
}
