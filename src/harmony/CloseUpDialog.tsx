/**
 * Add a fixed element from a separate close-up photo (a tile sample, a sofa
 * cushion, a cabinet door): choose the photo, draw around the item (or use
 * the whole photo), say what it is. Only its colours and a tiny thumbnail are
 * kept; the photo itself isn't saved.
 */
import { useEffect, useRef, useState } from 'react'
import { toDecodable } from '../photo/decode'
import { processPhoto } from '../workers/imageClient'
import { boundsOf } from './geometry'
import { colorsInPolygon, thumbBytes } from './sample'
import { LabelPicker } from './LabelPicker'

export interface CloseUpResult {
  label: string
  colors: { hex: string; weight: number }[]
  thumb?: Uint8Array
}

/** Long side of the copy the item is outlined on and read from. */
const VIEW_SIZE = 900

export function CloseUpDialog({ open, onClose, onAdd }: { open: boolean; onClose: () => void; onAdd: (r: CloseUpResult) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [image, setImage] = useState<HTMLCanvasElement | null>(null)
  const [path, setPath] = useState<{ x: number; y: number }[]>([])
  const drawing = useRef(false)
  const [label, setLabel] = useState('Tile')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
    if (!open) { setImage(null); setPath([]); setError(null); setBusy(null) }
  }, [open])

  // Draw the photo and the outline.
  useEffect(() => {
    const c = canvasRef.current
    if (!c || !image) return
    c.width = image.width
    c.height = image.height
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.drawImage(image, 0, 0)
    if (path.length < 2) return
    const w = Math.max(2, image.width / 250)
    ctx.lineJoin = 'round'
    ctx.beginPath()
    path.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
    if (!drawing.current) ctx.closePath()
    if (!drawing.current && path.length >= 3) {
      ctx.save()
      ctx.fillStyle = 'rgba(0,0,0,0.45)'
      ctx.beginPath()
      ctx.rect(0, 0, c.width, c.height)
      path.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.closePath()
      ctx.fill('evenodd')
      ctx.restore()
      ctx.beginPath()
      path.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.closePath()
    }
    ctx.lineWidth = w * 2
    ctx.strokeStyle = 'rgba(0,0,0,0.6)'
    ctx.stroke()
    ctx.lineWidth = w
    ctx.strokeStyle = '#fff'
    ctx.stroke()
  }, [image, path])

  const choose = async (file: File) => {
    setError(null)
    setBusy('Opening the photo…')
    try {
      const decodable = await toDecodable(file)
      const processed = await processPhoto(decodable.blob, decodable.orientation)
      const bmp = await createImageBitmap(processed.working)
      const s = Math.min(1, VIEW_SIZE / Math.max(bmp.width, bmp.height))
      const c = document.createElement('canvas')
      c.width = Math.round(bmp.width * s)
      c.height = Math.round(bmp.height * s)
      c.getContext('2d')?.drawImage(bmp, 0, 0, c.width, c.height)
      bmp.close()
      setImage(c)
      setPath([])
    } catch (err) {
      console.error(err)
      setError("This photo couldn't be opened. Try a JPEG, PNG or HEIC photo.")
    } finally {
      setBusy(null)
    }
  }

  const toImage = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * e.currentTarget.width, y: ((e.clientY - r.top) / r.height) * e.currentTarget.height }
  }

  const add = async () => {
    if (!image) return
    const poly = path.length >= 3 ? path : null
    const colors = colorsInPolygon(image, image.width, image.height, poly)
    if (!colors.length) { setError('No colors were found there. Draw around the item again, a little larger.'); return }
    const thumb = await thumbBytes(image, boundsOf(path, image.width, image.height))
    onAdd({ label, colors: colors.map((c) => ({ hex: c.hex, weight: Math.round(c.weight * 1000) / 1000 })), thumb })
  }

  return (
    <dialog ref={ref} className="dialog closeup-dialog" aria-labelledby="closeup-title" onCancel={(e) => { e.preventDefault(); onClose() }}>
      <h2 id="closeup-title">Add a close-up photo</h2>
      <input ref={fileRef} type="file" accept="image/*,.heic,.heif" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void choose(f) }} />
      {!image ? (
        <div className="closeup-start">
          <p>A close photo of something that stays in the room, like a tile sample, a sofa cushion or a cabinet door. Daylight works best.</p>
          <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => fileRef.current?.click()}>{busy ?? 'Choose a photo'}</button>
        </div>
      ) : (
        <>
          <p className="closeup-hint">Draw around the item with your finger or Apple Pencil, or leave it as is to use the whole photo.</p>
          <div className="closeup-stage">
            <canvas ref={canvasRef} className="closeup-canvas" aria-label="Close-up photo. Draw around the item."
              onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; setPath([toImage(e)]) }}
              onPointerMove={(e) => { if (drawing.current) { const q = toImage(e); setPath((p) => [...p, q]) } }}
              onPointerUp={() => { drawing.current = false; setPath((p) => (p.length < 3 ? [] : [...p])) }}
              onPointerCancel={() => { drawing.current = false; setPath([]) }} />
          </div>
          <div className="add-row">
            <span className="dock-note">{path.length >= 3 ? 'Using the outlined area' : 'Using the whole photo'}</span>
            {path.length > 0 && <button type="button" className="link-btn" onClick={() => setPath([])}>Clear outline</button>}
            <button type="button" className="link-btn" onClick={() => fileRef.current?.click()}>Choose another photo</button>
          </div>
          <LabelPicker value={label} onChange={setLabel} />
        </>
      )}
      {error && <p className="closeup-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        {image && <button type="button" className="btn btn-primary" onClick={() => void add()}>Add its colors</button>}
      </div>
    </dialog>
  )
}
