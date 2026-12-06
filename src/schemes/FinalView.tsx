/**
 * Final room view: a full-screen showcase of every painted photo of the room
 * in one scheme. Swipe (or use the arrows) between photos; the colours are
 * listed underneath; save any photo as an image with its colours.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Photo, type PhotoView, type Scheme, type Surface } from '../projects/db'
import { repo } from '../projects/repo'
import { correctedCanvas, detectStraighten, STRAIGHTEN_VERSION, useLightMatch } from './roomLook'
import { NO_STRAIGHTEN, type Straighten } from './straighten'
import type { Catalog } from '../catalog/catalog'
import { IconBack, IconClose, IconDownload, IconForward } from '../ui/icons'
import { freeCanvas, layersFor, OffscreenPhoto } from './roomRender'
import { ChipDots, legendFor, schemeOptions } from './CompareView'
import { fileName, photoWithLegend, saveCanvas } from './exportImage'

/** How many painted photos to keep ready (the one shown and its neighbours). */
const KEEP = 3

export function FinalView({ photos, startPhotoId, surfaces, schemes, catalog, roomName, onClose }: {
  photos: Photo[]
  startPhotoId: string
  surfaces: Surface[]
  schemes: Scheme[]
  catalog: Catalog
  roomName: string
  onClose: () => void
}) {
  const options = useMemo(() => schemeOptions(surfaces, schemes), [surfaces, schemes])
  const [optionKey, setOptionKey] = useState(options[0]?.key ?? '')
  const option = options.find((o) => o.key === optionKey) ?? options[0]

  // Photos with something marked to paint come first; others are left out unless none are marked.
  const markedIds = useLiveQuery(async () => {
    const rows = await db.masks.where('photoId').anyOf(photos.map((p) => p.id)).toArray()
    return new Set(rows.map((r) => r.photoId))
  }, [photos.map((p) => p.id).join(',')])
  const list = useMemo(() => {
    if (!markedIds) return []
    const marked = photos.filter((p) => markedIds.has(p.id))
    return marked.length ? marked : photos
  }, [photos, markedIds])
  const [index, setIndex] = useState(0)
  const startedAt = useRef(false)
  useEffect(() => {
    if (startedAt.current || !list.length) return
    startedAt.current = true
    setIndex(Math.max(0, list.findIndex((p) => p.id === startPhotoId)))
  }, [list, startPhotoId])
  const current = list[Math.min(index, list.length - 1)]

  // Straightening and matched light (see roomLook.ts).
  const roomView = useLiveQuery(() => repo.getRoomView(list[0]?.projectId ?? ''), [list[0]?.projectId])
  const views = useLiveQuery(async () => new Map((await repo.listPhotoViews(list.map((p) => p.id))).map((v) => [v.photoId, v])),
    [list.map((p) => p.id).join(',')], new Map<string, PhotoView>())
  const viewsRef = useRef(views)
  viewsRef.current = views
  const lightGains = useLightMatch(list)

  const layers = option ? layersFor(option.choices, catalog) : []
  const layerKey = layers.map((l) => `${l.id}:${l.hex}:${l.sheen}`).join(',')
  const matchOn = roomView?.matchLight ?? true
  // Wait for the matching gains (or for matching to be off) before painting, so photos don't flash.
  const lightReady = roomView !== undefined && (!matchOn || lightGains !== null)
  const gainsFor = (p: Photo) => (matchOn ? lightGains?.get(p.id) ?? null : null)
  const gainKey = (id: string) => { const g = matchOn ? lightGains?.get(id) : undefined; return g ? g.map((x) => x.toFixed(3)).join(',') : '-' }
  const keyFor = (p: Photo) => `${p.id}|${layerKey}|${gainKey(p.id)}`
  const [renders, setRenders] = useState<Map<string, HTMLCanvasElement>>(new Map())
  const rendersRef = useRef(renders)
  rendersRef.current = renders
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Paint the photo shown, then its neighbours; drop the rest to spare memory.
  const order = useMemo(() => {
    if (!list.length) return []
    const i = Math.min(index, list.length - 1)
    const out = [list[i], list[i + 1], list[i - 1]].filter(Boolean) as Photo[]
    return out.slice(0, KEEP)
  }, [list, index])
  const wanted = order.map(keyFor).join('\n')
  const orderRef = useRef(order)
  orderRef.current = order
  const layersRef = useRef(layers)
  layersRef.current = layers
  const gainsForRef = useRef(gainsFor)
  gainsForRef.current = gainsFor

  useEffect(() => {
    const keep = new Set(wanted.split('\n'))
    setRenders((prev) => {
      const stale = [...prev.keys()].filter((k) => !keep.has(k))
      if (!stale.length) return prev
      const next = new Map(prev)
      for (const k of stale) { freeCanvas(next.get(k)); next.delete(k) }
      return next
    })
    if (!lightReady) return
    let cancelled = false
    ;(async () => {
      for (const p of orderRef.current) {
        const k = keyFor(p)
        if (rendersRef.current.has(k)) continue
        let photo: OffscreenPhoto | null = null
        try {
          photo = await OffscreenPhoto.open(p, 1600, gainsForRef.current(p))
          if (cancelled) return
          // Find the photo's straight edges once (from the unpainted photo) and keep the result.
          const v = viewsRef.current.get(p.id)
          if (!v?.auto || v.auto.version !== STRAIGHTEN_VERSION) {
            const b = photo.base
            const auto = detectStraighten(b.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, b.width, b.height).data, b.width, b.height)
            void repo.setPhotoView(p.id, { auto })
          }
          const c = await photo.render(layersRef.current)
          if (cancelled) { freeCanvas(c); return }
          setRenders((prev) => new Map(prev).set(k, c))
        } catch (err) {
          console.error(err)
          if (!cancelled) setError("A photo couldn't be painted. Try closing other tabs, then open this view again.")
        } finally {
          photo?.dispose()
        }
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `wanted` captures the photos, colours and light
  }, [wanted, lightReady])
  useEffect(() => () => { rendersRef.current.forEach(freeCanvas) }, [])

  const go = (d: number) => setIndex((i) => Math.min(list.length - 1, Math.max(0, i + d)))
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Swipe between photos.
  const swipe = useRef<{ id: number; x: number; y: number } | null>(null)
  const [drag, setDrag] = useState(0)
  const painted = current ? renders.get(keyFor(current)) ?? null : null
  const view = current ? views.get(current.id) : undefined
  const straightenOn = roomView?.straighten ?? true
  const [adjusting, setAdjusting] = useState(false)
  const [draft, setDraft] = useState<Straighten | null>(null)
  useEffect(() => { setDraft(null); setAdjusting(false) }, [current?.id])
  const autoS: Straighten | null = view?.auto && view.auto.confidence !== 'none' ? view.auto : null
  const straighten: Straighten | null = draft ?? view?.manual ?? (straightenOn ? autoS : null)
  const lookKey = straighten ? `${straighten.roll.toFixed(2)},${straighten.vertical.toFixed(3)},${straighten.horizontal.toFixed(3)}` : '-'

  // The corrected picture for the photo shown (recomputed when the look changes; one frame at a time while sliding).
  const [image, setImage] = useState<HTMLCanvasElement | null>(null)
  const lookRef = useRef({ straighten })
  lookRef.current = { straighten }
  useEffect(() => {
    if (!painted) { setImage(null); return }
    const raf = requestAnimationFrame(() => {
      const c = correctedCanvas(painted, lookRef.current.straighten)
      setImage((prev) => { if (prev && prev !== c) freeCanvas(prev); return c })
    })
    return () => cancelAnimationFrame(raf)
  }, [painted, lookKey])
  useEffect(() => () => setImage((prev) => { freeCanvas(prev); return null }), [])

  // Save slider changes shortly after they stop.
  useEffect(() => {
    if (!draft || !current) return
    const id = current.id
    const t = setTimeout(() => void repo.setPhotoView(id, { manual: draft }), 400)
    return () => clearTimeout(t)
  }, [draft, current])
  const legend = option ? legendFor(option.choices, catalog) : []

  const save = async () => {
    if (!image || !option) return
    setSaving(true)
    try {
      const out = photoWithLegend(image, `${roomName} · ${option.title}`, legend)
      await saveCanvas(out, fileName(roomName, option.title, list.length > 1 ? `photo ${index + 1}` : ''))
      freeCanvas(out)
    } catch (err) {
      console.error(err)
      setError("The image couldn't be saved.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="overlay-screen final-view" role="dialog" aria-modal="true" aria-label="Final room view">
      <header className="overlay-bar">
        <h2>{roomName}</h2>
        <div className="overlay-bar-actions">
          <button type="button" className="btn" disabled={!image || saving} onClick={() => void save()}>
            <IconDownload width={20} height={20} /> {saving ? 'Saving…' : 'Save image'}
          </button>
          <button type="button" className="icon-btn" aria-label="Close final room view" onClick={onClose}><IconClose /></button>
        </div>
      </header>

      {options.length > 1 && (
        <div className="compare-choose final-choose" role="radiogroup" aria-label="Scheme">
          {options.map((o) => (
            <button key={o.key} type="button" role="radio" aria-checked={o.key === option?.key}
              className={o.key === option?.key ? 'pick-chip on' : 'pick-chip'} onClick={() => setOptionKey(o.key)}>
              <ChipDots choices={o.choices} catalog={catalog} />
              {o.title}
            </button>
          ))}
        </div>
      )}

      <div className="final-tools">
        <label className="final-toggle">
          <input type="checkbox" checked={straightenOn} onChange={(e) => current && void repo.setRoomView(current.projectId, { straighten: e.target.checked })} />
          <span>Straighten</span>
        </label>
        <label className="final-toggle">
          <input type="checkbox" checked={matchOn} disabled={list.length < 2} onChange={(e) => current && void repo.setRoomView(current.projectId, { matchLight: e.target.checked })} />
          <span>Match brightness</span>
        </label>
        <button type="button" className={adjusting ? 'pick-chip on' : 'pick-chip'} aria-expanded={adjusting} onClick={() => setAdjusting((a) => !a)}>
          Adjust straightening
        </button>
      </div>
      {adjusting && current && (
        <StraightenPanel
          value={straighten ?? NO_STRAIGHTEN}
          found={straightenOn ? view?.auto?.confidence ?? null : 'off'}
          manual={!!(draft ?? view?.manual)}
          onChange={setDraft}
          onReset={() => { setDraft(null); void repo.setPhotoView(current.id, { manual: undefined }) }}
          onDone={() => setAdjusting(false)}
        />
      )}

      <div
        className="final-stage"
        onPointerDown={(e) => { if ((e.target as HTMLElement).closest('button')) return; swipe.current = { id: e.pointerId, x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId) }}
        onPointerMove={(e) => { if (swipe.current?.id === e.pointerId) setDrag(e.clientX - swipe.current.x) }}
        onPointerUp={(e) => {
          const s = swipe.current
          swipe.current = null
          setDrag(0)
          if (!s || s.id !== e.pointerId) return
          const dx = e.clientX - s.x, dy = e.clientY - s.y
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1)
        }}
        onPointerCancel={() => { swipe.current = null; setDrag(0) }}
      >
        <CanvasHost canvas={image} label={current ? `${current.name}, painted with ${option?.title ?? 'no colors'}` : ''} offset={drag} />
        {!image && !error && <div className="stage-status" role="status">Painting the room…</div>}
        {error && <div className="stage-status error" role="alert">{error}</div>}
        {list.length > 1 && (
          <>
            <button type="button" className="final-nav prev" aria-label="Previous photo" disabled={index <= 0} onClick={() => go(-1)}><IconBack /></button>
            <button type="button" className="final-nav next" aria-label="Next photo" disabled={index >= list.length - 1} onClick={() => go(1)}><IconForward /></button>
          </>
        )}
      </div>

      <footer className="final-foot">
        {list.length > 1 && (
          <div className="final-dots" aria-label={`Photo ${index + 1} of ${list.length}`}>
            {list.map((p, i) => (
              <button key={p.id} type="button" className={i === index ? 'dot on' : 'dot'} aria-label={`Photo ${i + 1}`} aria-current={i === index} onClick={() => setIndex(i)} />
            ))}
          </div>
        )}
        <ul className="final-legend" aria-label="Colors">
          {legend.map((l) => (
            <li key={l.label}>
              <span className="scheme-swatch" style={{ background: l.hex }} aria-hidden="true" />
              <span className="scheme-swatch-text">
                <span className="scheme-swatch-surface">{l.label}</span>
                <span className="scheme-swatch-name">{l.name} <span className="muted">{l.code}</span></span>
              </span>
            </li>
          ))}
        </ul>
      </footer>
    </div>
  )
}

/** Shows a canvas made elsewhere, fitted to the space. */
function CanvasHost({ canvas, label, offset }: { canvas: HTMLCanvasElement | null; label: string; offset: number }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = host.current
    if (!el) return
    el.replaceChildren()
    if (canvas) {
      canvas.className = 'final-canvas'
      canvas.setAttribute('role', 'img')
      canvas.setAttribute('aria-label', label)
      el.appendChild(canvas)
    }
  }, [canvas, label])
  return <div ref={host} className="final-canvas-host" style={offset ? { transform: `translateX(${offset * 0.6}px)` } : undefined} />
}

const SLIDERS: { key: keyof Straighten; label: string; min: number; max: number; step: number; show: (v: number) => string }[] = [
  { key: 'roll', label: 'Tilt', min: -10, max: 10, step: 0.1, show: (v) => `${v.toFixed(1)}°` },
  { key: 'vertical', label: 'Up / down', min: -0.35, max: 0.35, step: 0.005, show: (v) => `${Math.round(v * 100)}` },
  { key: 'horizontal', label: 'Left / right', min: -0.35, max: 0.35, step: 0.005, show: (v) => `${Math.round(v * 100)}` },
]

/** Fine-tune the straightening of the photo shown. */
function StraightenPanel({ value, found, manual, onChange, onReset, onDone }: {
  value: Straighten
  found: 'good' | 'rough' | 'none' | 'off' | null
  manual: boolean
  onChange: (s: Straighten) => void
  onReset: () => void
  onDone: () => void
}) {
  const note = manual ? 'Adjusted by hand for this photo.'
    : found === 'good' ? 'Straightened automatically from the door frames and wall corners.'
    : found === 'rough' ? 'Only a few straight edges were found, so check it.'
    : found === 'none' ? 'No straight edges were found. Use the sliders.'
    : found === 'off' ? 'Straighten is off; sliders adjust this photo only.'
    : 'Looking for straight edges…'
  return (
    <div className="straighten-panel" role="group" aria-label="Straighten this photo">
      <p className="straighten-note">{note} Up / down fixes walls that lean in when the camera pointed up or down.</p>
      {SLIDERS.map((s) => (
        <label key={s.key} className="straighten-slider">
          <span>{s.label}</span>
          <input type="range" min={s.min} max={s.max} step={s.step} value={value[s.key]}
            onChange={(e) => onChange({ ...value, [s.key]: Number(e.target.value) })} />
          <output>{s.show(value[s.key])}</output>
        </label>
      ))}
      <div className="straighten-actions">
        <button type="button" className="btn" disabled={!manual} onClick={onReset}>Back to automatic</button>
        <button type="button" className="btn" onClick={() => onChange(NO_STRAIGHTEN)}>No straightening</button>
        <button type="button" className="btn" onClick={onDone}>Done</button>
      </div>
    </div>
  )
}
