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
import { LinkError, imageFromClipboard, imageFromLink } from './fromLink'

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
    if (!open) { setImage(null); setPath([]); setError(null); setBusy(null); setLink('') }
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

  const [link, setLink] = useState('')
  const fromSource = async (get: () => Promise<Blob>, busyText: string) => {
    setError(null)
    setBusy(busyText)
    let blob: Blob
    try { blob = await get() } catch (err) {
      setError(err instanceof LinkError ? err.message : "That picture couldn't be opened.")
      setBusy(null)
      return
    }
    await choose(new File([blob], 'picture', { type: blob.type || 'image/png' }))
  }

  const choose = async (file: File) => {
    setError(null)
    setBusy('Opening the picture…')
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
      setError("This picture couldn't be opened. Try a JPEG, PNG or HEIC picture.")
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
    <dialog ref={ref} className="dialog closeup-dialog" aria-labelledby="closeup-title" onCancel={(e) => { e.preventDefault(); onClose() }}
      onPaste={(e) => {
        if ((e.target as HTMLElement).tagName === 'INPUT') return
        const file = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'))
        if (file) { e.preventDefault(); void choose(file) }
      }}>
      <h2 id="closeup-title">Add a picture</h2>
      <input ref={fileRef} type="file" accept="image/*,.heic,.heif" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void choose(f) }} />
      {!image ? (
        <div className="closeup-start">
          <p>A picture of something in the room or that you'd like to add: furniture, art, a rug, bedding, a tile sample. A close photo in daylight, a screenshot or a shop picture all work.</p>
          <div className="closeup-ways">
            <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => fileRef.current?.click()}>Choose a picture</button>
            <button type="button" className="btn" disabled={!!busy} onClick={() => void fromSource(imageFromClipboard, 'Pasting…')}>Paste picture</button>
          </div>
          <form className="closeup-link" onSubmit={(e) => { e.preventDefault(); if (link.trim()) void fromSource(() => imageFromLink(link), 'Loading the link…') }}>
            <label htmlFor="closeup-link-input">Or a link to a picture</label>
            <div className="closeup-link-row">
              <input id="closeup-link-input" className="input" type="url" inputMode="url" placeholder="https://" value={link}
                onChange={(e) => setLink(e.target.value)} autoComplete="off" enterKeyHint="go" />
              <button type="submit" className="btn" disabled={!!busy || !link.trim()}>Load</button>
            </div>
            <p className="closeup-note">Some shops don't allow their pictures to be loaded from a link. If yours doesn't, copy the picture and tap Paste picture.</p>
          </form>
          {busy && <p className="dock-note" role="status">{busy}</p>}
        </div>
      ) : (
        <>
          <p className="closeup-hint">Draw around the item with your finger or Apple Pencil, or leave it as is to use the whole picture. Plain white backgrounds are ignored.</p>
          <div className="closeup-stage">
            <canvas ref={canvasRef} className="closeup-canvas" aria-label="Picture. Draw around the item."
              onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; setPath([toImage(e)]) }}
              onPointerMove={(e) => { if (drawing.current) { const q = toImage(e); setPath((p) => [...p, q]) } }}
              onPointerUp={() => { drawing.current = false; setPath((p) => (p.length < 3 ? [] : [...p])) }}
              onPointerCancel={() => { drawing.current = false; setPath([]) }} />
          </div>
          <div className="add-row">
            <span className="dock-note">{path.length >= 3 ? 'Using the outlined area' : 'Using the whole picture'}</span>
            {path.length > 0 && <button type="button" className="link-btn" onClick={() => setPath([])}>Clear outline</button>}
            <button type="button" className="link-btn" onClick={() => fileRef.current?.click()}>Choose another picture</button>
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
