/**
 * Compare 2–4 schemes side by side on one photo of the room (a grid on the
 * iPad), with zoom and pan synced. Save the comparison as an image.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Photo, Scheme, Surface } from '../projects/db'
import { schemeMatches } from '../projects/repo'
import { codeKey, type Catalog } from '../catalog/catalog'
import { IconClose, IconDownload, IconFit } from '../ui/icons'
import { currentChoices, freeCanvas, layersFor, OffscreenPhoto, schemeChoices, type PaintChoice } from './roomRender'
import { SyncedPanes } from './SyncedPanes'
import { fileName, gridImage, saveCanvas, type LegendItem } from './exportImage'
import { useObjectUrl } from '../ui/useObjectUrl'
import { MOUSE } from '../ui/pointer'

const NOW = 'now'
const MAX = 4

interface Option {
  key: string
  title: string
  choices: PaintChoice[]
}

export function legendFor(choices: PaintChoice[], catalog: Catalog): LegendItem[] {
  const out: LegendItem[] = []
  for (const c of choices) {
    const color = c.colorCode ? catalog.byCode.get(codeKey(c.colorCode)) : undefined
    if (color) out.push({ label: c.name, name: color.name, code: color.code, hex: color.hex })
  }
  return out
}

/** "Walls: Silver Drop" — the first painted surface, for a caption. */
function caption(choices: PaintChoice[], catalog: Catalog): string {
  const items = legendFor(choices, catalog)
  return items.slice(0, 2).map((i) => `${i.label}: ${i.name}`).join(' · ') || 'Unpainted'
}

export function schemeOptions(surfaces: Surface[], schemes: Scheme[]): Option[] {
  const now = currentChoices(surfaces)
  const matching = schemes.find((s) => schemeMatches(s, surfaces))
  const opts: Option[] = []
  if (!matching && now.some((c) => c.colorCode)) opts.push({ key: NOW, title: 'On the photo now', choices: now })
  for (const s of schemes) opts.push({ key: s.id, title: s.name, choices: schemeChoices(s, surfaces) })
  return opts
}

export function CompareView({ photos, startPhotoId, surfaces, schemes, catalog, roomName, onClose }: {
  photos: Photo[]
  startPhotoId: string
  surfaces: Surface[]
  schemes: Scheme[]
  catalog: Catalog
  roomName: string
  onClose: () => void
}) {
  const options = useMemo(() => schemeOptions(surfaces, schemes), [surfaces, schemes])
  const [selected, setSelected] = useState<string[]>(() => options.slice(0, MAX).map((o) => o.key))
  const [photoId, setPhotoId] = useState(startPhotoId)
  const [renders, setRenders] = useState<Map<string, HTMLCanvasElement>>(new Map())
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [resetKey, setResetKey] = useState(0)
  const photo = photos.find((p) => p.id === photoId) ?? photos[0]
  const photoRef = useRef(photo)
  photoRef.current = photo
  const shown = options.filter((o) => selected.includes(o.key))
  const rendersRef = useRef(renders)
  rendersRef.current = renders

  // One off-screen copy of the chosen photo; each chosen scheme is painted on it.
  const [offscreen, setOffscreen] = useState<OffscreenPhoto | null>(null)
  useEffect(() => {
    let cancelled = false
    let opened: OffscreenPhoto | null = null
    setOffscreen(null)
    setError(null)
    setRenders((prev) => { prev.forEach(freeCanvas); return new Map() })
    OffscreenPhoto.open(photoRef.current, 1600).then((o) => {
      if (cancelled) { o.dispose(); return }
      opened = o
      setOffscreen(o)
    }).catch((err) => {
      console.error(err)
      if (!cancelled) setError("This photo couldn't be opened for comparing.")
    })
    return () => { cancelled = true; opened?.dispose() }
  }, [photo.id])

  // Paint whichever chosen schemes aren't painted yet (one at a time, to spare memory).
  const keyOf = (o: Option) => `${o.key}|${layersFor(o.choices, catalog).map((l) => `${l.id}:${l.hex}:${l.sheen}`).join(',')}`
  const wanted = shown.map(keyOf).join('\n')
  useEffect(() => {
    if (!offscreen) return
    let cancelled = false
    ;(async () => {
      for (const o of shown) {
        const k = keyOf(o)
        if (rendersRef.current.has(k)) continue
        try {
          const c = await offscreen.render(layersFor(o.choices, catalog))
          if (cancelled) { freeCanvas(c); return }
          setRenders((prev) => new Map(prev).set(k, c))
        } catch (err) {
          console.error(err)
          if (!cancelled) setError("The schemes couldn't be painted. Try closing other tabs, then try again.")
          return
        }
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `wanted` captures the chosen schemes and colours
  }, [offscreen, wanted, catalog])

  // Free renders of schemes no longer chosen.
  useEffect(() => {
    const keep = new Set(shown.map(keyOf))
    const stale = [...renders.keys()].filter((k) => !keep.has(k))
    if (stale.length) setRenders((prev) => {
      const next = new Map(prev)
      for (const k of stale) { freeCanvas(next.get(k)); next.delete(k) }
      return next
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted])
  useEffect(() => () => { rendersRef.current.forEach(freeCanvas) }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const toggle = (key: string) => setSelected((sel) => {
    if (sel.includes(key)) return sel.filter((k) => k !== key)
    if (sel.length >= MAX) return sel
    return options.filter((o) => o.key === key || sel.includes(o.key)).map((o) => o.key)
  })

  const panes = shown.map((o) => ({ key: o.key, title: o.title, subtitle: caption(o.choices, catalog), image: renders.get(keyOf(o)) ?? null }))
  const ready = panes.length > 0 && panes.every((p) => p.image)

  const save = async () => {
    if (!ready) return
    setSaving(true)
    try {
      const img = gridImage(shown.map((o) => ({ image: renders.get(keyOf(o))!, title: o.title, items: legendFor(o.choices, catalog) })))
      await saveCanvas(img, fileName(roomName, 'comparison'))
      freeCanvas(img)
    } catch (err) {
      console.error(err)
      setError("The image couldn't be saved.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="overlay-screen compare-view" role="dialog" aria-modal="true" aria-label="Compare schemes">
      <header className="overlay-bar">
        <h2>Compare</h2>
        <div className="overlay-bar-actions">
          <button type="button" className="icon-btn" aria-label="Show the whole photo" title="Show the whole photo" onClick={() => setResetKey((k) => k + 1)}><IconFit /></button>
          <button type="button" className="btn" disabled={!ready || saving} onClick={() => void save()}>
            <IconDownload width={20} height={20} /> {saving ? 'Saving…' : 'Save image'}
          </button>
          <button type="button" className="icon-btn" aria-label="Close compare" onClick={onClose}><IconClose /></button>
        </div>
      </header>

      <div className="compare-pickers">
        <div className="compare-choose" role="group" aria-label={`Schemes to compare (up to ${MAX})`}>
          {options.map((o) => {
            const on = selected.includes(o.key)
            return (
              <button key={o.key} type="button" className={on ? 'pick-chip on' : 'pick-chip'} aria-pressed={on}
                disabled={!on && selected.length >= MAX} onClick={() => toggle(o.key)}>
                <ChipDots choices={o.choices} catalog={catalog} />
                {o.title}
              </button>
            )
          })}
        </div>
        {photos.length > 1 && (
          <div className="compare-photos" role="group" aria-label="Photo">
            {photos.map((p) => (
              <PhotoPick key={p.id} photo={p} active={p.id === photo.id} onPick={() => setPhotoId(p.id)} />
            ))}
          </div>
        )}
      </div>

      <div className="compare-stage">
        {error && <p className="stage-status error" role="alert">{error}</p>}
        {!error && panes.length === 0 && <p className="compare-empty">Choose two to four schemes above.</p>}
        {!error && panes.length > 0 && (
          <SyncedPanes panes={panes} aspect={offscreen ? offscreen.width / offscreen.height : 4 / 3} resetKey={resetKey} />
        )}
      </div>
      <p className="overlay-foot">{MOUSE ? 'Scroll to zoom and drag to move; all pictures follow. Double-click to zoom in or out.' : 'Pinch to zoom; all pictures follow. Double-tap to zoom in or out.'} Screen colors are approximations.</p>
    </div>
  )
}

export function ChipDots({ choices, catalog }: { choices: PaintChoice[]; catalog: Catalog }) {
  return (
    <span className="chip-dots" aria-hidden="true">
      {layersFor(choices, catalog).slice(0, 4).map((l) => <span key={l.id} style={{ background: l.hex }} />)}
    </span>
  )
}

export function PhotoPick({ photo, active, onPick }: { photo: Photo; active: boolean; onPick: () => void }) {
  const url = useObjectUrl(photo.thumb)
  return (
    <button type="button" className={active ? 'photo-pick active' : 'photo-pick'} aria-pressed={active} aria-label={photo.name} onClick={onPick}>
      {url && <img src={url} alt="" />}
    </button>
  )
}
