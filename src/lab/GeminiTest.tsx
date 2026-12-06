/**
 * "Try Gemini" section of the test page. Sends the chosen photo to Google's Gemini to
 * (1) outline walls, ceiling, trim and doors, which we then paint with our own recolouring,
 * and (2) repaint the walls or tidy the room with Gemini's photo editing.
 * The API key is kept only in this browser and only ever sent to Google.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Photo } from '../projects/db'
import { fitLong, scalePixels } from '../ml/client'
import { REGION_LABELS, REGION_TINTS, type RegionKind } from '../ml/regions'
import { drawMaskOverlay } from '../ui/maskOverlay'
import { useCatalog } from '../catalog/useCatalog'
import type { CatalogColor } from '../catalog/catalog'
import { recolorInto, regionStats, targetLab } from '../color/recolor'
import { deltaE2000, describeDeltaE } from '../color/deltaE'
import { hexToLab } from '../color/lab'
import type { LabRegion } from './protocol'
import {
  DEFAULT_EDIT_MODEL, DEFAULT_OUTLINE_MODEL, OUTLINE_GROUPS, TIDY_PROMPT, boxMask, composeRegions, edit, fillPolygon, friendlyError,
  kindFor, loadKey, meanHex, outline, outlinePrompt, polygonsPixels, repaintPrompt, saveKey, type GeminiItem,
} from './gemini'

interface Px { mid: Uint8ClampedArray; mw: number; mh: number }
type Job = 'outline' | 'repaint' | 'tidy'

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`

/** The photo at a size Gemini handles well, as base64 JPEG (no data: prefix). */
async function photoJpeg(photo: Photo): Promise<{ jpeg: string; px: Px }> {
  const bmp = await createImageBitmap(photo.edited ?? photo.working)
  const [mw, mh] = fitLong(bmp.width, bmp.height, 1024)
  const mid = scalePixels(bmp, mw, mh)
  const [jw, jh] = fitLong(bmp.width, bmp.height, 1536)
  const c = document.createElement('canvas')
  c.width = jw; c.height = jh
  c.getContext('2d')!.drawImage(bmp, 0, 0, jw, jh)
  bmp.close()
  const url = c.toDataURL('image/jpeg', 0.9)
  return { jpeg: url.slice(url.indexOf(',') + 1), px: { mid, mw, mh } }
}

/**
 * One Gemini area as a 0/1 map at w × h: its polygon outline, or a PNG mask over its box.
 * Null when the outline is missing or broken (it then falls back to the box).
 */
async function areaMask(item: GeminiItem, w: number, h: number): Promise<Uint8Array | null> {
  const out = new Uint8Array(w * h)
  if (Array.isArray(item.mask)) {
    const polys = polygonsPixels(item, w, h)
    for (const p of polys) fillPolygon(out, w, h, p)
    return polys.length && out.some((v) => v) ? out : null
  }
  if (typeof item.mask !== 'string' || !item.mask) return null
  const [y0, x0, y1, x1] = item.box_2d.map((v, i) => Math.round((v / 1000) * (i % 2 ? w : h)))
  const bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0)
  const src = item.mask.startsWith('data:') ? item.mask : `data:image/png;base64,${item.mask}`
  const img = await createImageBitmap(await (await fetch(src)).blob())
  const c = document.createElement('canvas')
  c.width = bw; c.height = bh
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, bw, bh)
  img.close()
  const d = ctx.getImageData(0, 0, bw, bh).data
  let n = 0
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const X = x0 + x, Y = y0 + y
    if (X >= 0 && X < w && Y >= 0 && Y < h && d[(y * bw + x) * 4] > 127) { out[Y * w + X] = 1; n++ }
  }
  return n ? out : null
}

/** Our recolouring of the given walls, as pixels. */
function paintWalls(px: Px, walls: Uint8Array, hex: string): Uint8ClampedArray {
  const out = px.mid.slice()
  recolorInto(px.mid, out, px.mw, walls, { target: targetLab(hex), sheen: 'eggshell', stats: regionStats(px.mid, walls) })
  return out
}

/** An edited photo from Gemini, resized to our working size so it lines up with the masks. */
async function imagePixels(dataUrl: string, w: number, h: number): Promise<Uint8ClampedArray> {
  const img = await createImageBitmap(await (await fetch(dataUrl)).blob())
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, w, h)
  img.close()
  return ctx.getImageData(0, 0, w, h).data
}

export function GeminiTest({ photo, appRegions }: { photo: Photo | null; appRegions: LabRegion[] | null }) {
  const [key, setKey] = useState(loadKey)
  const [draftKey, setDraftKey] = useState('')
  const [outlineModel, setOutlineModel] = useState(DEFAULT_OUTLINE_MODEL)
  const [editModel, setEditModel] = useState(DEFAULT_EDIT_MODEL)
  const { catalog } = useCatalog()
  const [query, setQuery] = useState('')
  const [color, setColor] = useState<CatalogColor | null>(null)
  const [busy, setBusy] = useState<Job | null>(null)
  const [error, setError] = useState('')
  const [px, setPx] = useState<Px | null>(null)
  const [regions, setRegions] = useState<LabRegion[] | null>(null)
  const [raw, setRaw] = useState('')
  const [step, setStep] = useState('')
  const [notes, setNotes] = useState('')
  const [repaint, setRepaint] = useState<{ url: string; text: string; pixels: Uint8ClampedArray; hex: string; name: string } | null>(null)
  const [tidy, setTidy] = useState<{ url: string; text: string } | null>(null)
  const [times, setTimes] = useState<Partial<Record<Job, number>>>({})

  // A new photo starts fresh.
  useEffect(() => { setPx(null); setRegions(null); setRaw(''); setNotes(''); setRepaint(null); setTidy(null); setTimes({}); setError('') }, [photo?.id])

  const matches = useMemo(() => {
    if (!catalog) return []
    const words = query.toLowerCase().replace(/[^a-z0-9 ]+/g, '').split(/\s+/).filter(Boolean)
    if (!words.length) return []
    return catalog.colors.filter((c) => !c.retired && words.every((w) => c.searchKey.includes(w))).slice(0, 8)
  }, [catalog, query])

  async function run(job: Job) {
    if (!photo || !key || busy) return
    if (job === 'repaint' && !color) { setError('Pick a Behr color first.'); return }
    setBusy(job); setError('')
    try {
      const { jpeg, px: p } = await photoJpeg(photo)
      setPx(p)
      const t = performance.now()
      if (job === 'outline') {
        const areas: { kind: RegionKind; mask: Uint8Array }[] = []
        const replies: string[] = []
        const missing: string[] = []
        let boxes = 0
        for (const [i, g] of OUTLINE_GROUPS.entries()) {
          setStep(`Asking Gemini for the ${g.name} (${i + 1} of ${OUTLINE_GROUPS.length})…`)
          const r = await outline(outlineModel, key, jpeg, outlinePrompt(g))
          replies.push(`— ${g.name} —\n${r.raw}`)
          let found = 0
          for (const item of r.items) {
            const kind = kindFor(item.label)
            if (!kind) continue
            let mask = await areaMask(item, p.mw, p.mh).catch(() => null)
            if (!mask) { mask = boxMask(item, p.mw, p.mh); boxes++ }
            areas.push({ kind, mask })
            found++
          }
          if (!found) missing.push(g.name)
        }
        setStep('')
        setRaw(replies.join('\n\n'))
        setNotes([
          missing.length ? `Gemini found no ${missing.join(', ')}.` : '',
          boxes ? `${boxes} outline${boxes > 1 ? 's' : ''} came back broken, so ${boxes > 1 ? 'they’re' : 'it’s'} shown as a plain box.` : '',
        ].filter(Boolean).join(' '))
        if (!areas.length) throw new Error('Gemini answered, but without any outlines we could use. Its replies are below.')
        setRegions(composeRegions(areas, p.mw, p.mh))
      } else {
        const r = await edit(editModel, key, jpeg, job === 'repaint' ? repaintPrompt(color!.name, color!.hex) : TIDY_PROMPT)
        if (!r.image) throw new Error(`Gemini didn’t send back a picture.${r.text ? ` It said: “${r.text}”` : ''}`)
        if (job === 'repaint') setRepaint({ url: r.image, text: r.text, pixels: await imagePixels(r.image, p.mw, p.mh), hex: color!.hex, name: `${color!.name} ${color!.code}` })
        else setTidy({ url: r.image, text: r.text })
      }
      setTimes((s) => ({ ...s, [job]: performance.now() - t }))
    } catch (err) {
      console.error(err)
      setStep('')
      setError(friendlyError(err, job !== 'outline'))
    } finally {
      setBusy(null)
    }
  }

  const geminiWalls = regions?.find((r) => r.kind === 'walls')?.mask ?? null
  const appWalls = appRegions?.find((r) => r.kind === 'walls')?.mask ?? null
  // Measure wall colour in Gemini's repaint with the best walls we have.
  const measureWalls = geminiWalls ?? appWalls
  const paintedGemini = useMemo(() => (px && color && geminiWalls ? paintWalls(px, geminiWalls, color.hex) : null), [px, color, geminiWalls])
  const paintedApp = useMemo(() => (px && color && appWalls && appWalls.length === px.mw * px.mh ? paintWalls(px, appWalls, color.hex) : null), [px, color, appWalls])
  const check = useMemo(() => {
    if (!px || !repaint || !measureWalls) return null
    return { gemini: meanHex(repaint.pixels, measureWalls), ours: meanHex(paintWalls(px, measureWalls, repaint.hex), measureWalls), before: meanHex(px.mid, measureWalls) }
  }, [px, repaint, measureWalls])

  return (
    <section className="gem">
      <h2>4. Try Gemini</h2>
      <p className="gem-warn">
        This part sends the photo you picked to Google’s Gemini. Nothing is sent until you press one of the
        Gemini buttons. Your key is saved only in this browser on this device.
      </p>

      {!key ? (
        <form className="gem-key" onSubmit={(e) => { e.preventDefault(); const k = draftKey.trim(); if (k) { saveKey(k); setKey(k); setDraftKey('') } }}>
          <label htmlFor="gem-key">Your Gemini API key</label>
          <div className="lab-row">
            <input id="gem-key" type="password" autoComplete="off" spellCheck={false} value={draftKey} onChange={(e) => setDraftKey(e.target.value)} placeholder="Paste it here" />
            <button className="lab-go" type="submit" disabled={!draftKey.trim()}>Save key</button>
          </div>
          <p className="muted">Get one free at aistudio.google.com: sign in, choose Get API key, then Create API key, and copy it.</p>
        </form>
      ) : (
        <p className="lab-row">Key saved on this device. <button className="gem-link" onClick={() => { saveKey(''); setKey('') }}>Forget key</button></p>
      )}

      <details className="gem-advanced">
        <summary>Advanced: model names</summary>
        <label className="lab-row">Finding surfaces <input value={outlineModel} onChange={(e) => setOutlineModel(e.target.value.trim())} /></label>
        <label className="lab-row">Photo editing <input value={editModel} onChange={(e) => setEditModel(e.target.value.trim())} /></label>
      </details>

      <div className="gem-actions">
        <div>
          <button className="lab-go" onClick={() => run('outline')} disabled={!photo || !key || !!busy}>{busy === 'outline' ? 'Asking Gemini…' : 'Find surfaces with Gemini'}</button>
          <p className="muted">Free. Gemini outlines the walls, ceiling, trim, doors, cabinets and floor one at a time (about half a minute); the app paints them.</p>
        </div>
        <div>
          <label className="gem-color">
            Behr color for the walls
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or code" />
          </label>
          {matches.length > 0 && (
            <div className="gem-matches">
              {matches.map((c) => (
                <button key={c.code} aria-pressed={color?.code === c.code} onClick={() => { setColor(c); setQuery('') }}>
                  <span className="lab-swatch" style={{ background: c.hex }} /> {c.name} <span className="muted">{c.code}</span>
                </button>
              ))}
            </div>
          )}
          {color && <p className="lab-row"><span className="gem-chip" style={{ background: color.hex }} /> {color.name} ({color.code})</p>}
        </div>
        <div>
          <button className="lab-go" onClick={() => run('repaint')} disabled={!photo || !key || !color || !!busy}>{busy === 'repaint' ? 'Gemini is painting… (up to a minute)' : 'Repaint walls with Gemini'}</button>
          <button className="lab-go" onClick={() => run('tidy')} disabled={!photo || !key || !!busy}>{busy === 'tidy' ? 'Gemini is tidying… (up to a minute)' : 'Tidy up the room with Gemini'}</button>
          <p className="muted">Photo editing needs billing turned on for your key: about 4 to 7 cents per picture.</p>
        </div>
      </div>
      {!photo && <p className="muted">Pick a photo above first.</p>}
      {step && <p className="muted" role="status">{step}</p>}
      {error && <p className="lab-error" role="alert">{error}</p>}
      {notes && <p className="muted">{notes}</p>}

      {px && (regions || repaint || tidy) && (
        <div className="lab-results">
          {regions && <Overlay title="Gemini’s outlines" px={px} regions={regions} note={times.outline ? `took ${secs(times.outline)}` : ''} />}
          {appRegions && regions && <Overlay title="The app’s detection" px={px} regions={appRegions} note="from Compare" />}
          {color && paintedGemini && <Pixels title={`App paints Gemini’s walls: ${color.name}`} pixels={paintedGemini} px={px} />}
          {color && paintedApp && <Pixels title={`App paints its own walls: ${color.name}`} pixels={paintedApp} px={px} />}
          {repaint && (
            <figure className="lab-result">
              <figcaption><strong>Gemini repainted the walls: {repaint.name}</strong>{times.repaint ? <span className="muted"> · took {secs(times.repaint)}</span> : null}</figcaption>
              <img className="gem-img" src={repaint.url} alt={`The photo with the walls repainted by Gemini in ${repaint.name}`} />
              <ColorCheck hex={repaint.hex} gemini={check?.gemini ?? null} ours={check?.ours ?? null} before={check?.before ?? null} />
              {repaint.text && <p className="muted">Gemini said: {repaint.text}</p>}
            </figure>
          )}
          {tidy && (
            <figure className="lab-result">
              <figcaption><strong>Gemini tidied the room</strong>{times.tidy ? <span className="muted"> · took {secs(times.tidy)}</span> : null}</figcaption>
              <img className="gem-img" src={tidy.url} alt="The photo tidied up by Gemini" />
              {tidy.text && <p className="muted">Gemini said: {tidy.text}</p>}
            </figure>
          )}
        </div>
      )}
      {raw && <details><summary>Gemini’s reply (for troubleshooting)</summary><pre className="gem-raw">{raw.slice(0, 20000)}</pre></details>}
    </section>
  )
}

function Overlay({ title, px, regions, note }: { title: string; px: Px; regions: LabRegion[]; note: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    c.width = px.mw; c.height = px.mh
    const ctx = c.getContext('2d')!
    ctx.putImageData(new ImageData(new Uint8ClampedArray(px.mid), px.mw, px.mh), 0, 0)
    ctx.drawImage(drawMaskOverlay(regions.map((r) => ({ data: r.mask, tint: REGION_TINTS[r.kind], alpha: 0.55, outline: true })), px.mw, px.mh), 0, 0)
  }, [px, regions])
  return (
    <figure className="lab-result">
      <figcaption><strong>{title}</strong>{note && <span className="muted"> · {note}</span>}</figcaption>
      <canvas ref={ref} />
      <ul className="lab-legend">
        {regions.map((r) => {
          const [R, G, B] = REGION_TINTS[r.kind]
          return <li key={r.kind}><span className="lab-swatch" style={{ background: `rgb(${R} ${G} ${B})` }} /> {REGION_LABELS[r.kind]} {Math.round(r.area * 100)}%</li>
        })}
      </ul>
    </figure>
  )
}

function Pixels({ title, pixels, px }: { title: string; pixels: Uint8ClampedArray; px: Px }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    c.width = px.mw; c.height = px.mh
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(pixels), px.mw, px.mh), 0, 0)
  }, [pixels, px])
  return (
    <figure className="lab-result">
      <figcaption><strong>{title}</strong></figcaption>
      <canvas ref={ref} />
    </figure>
  )
}

/** Average wall colour before, in Gemini's repaint and in ours, next to the paint chip. */
function ColorCheck({ hex, gemini, ours, before }: { hex: string; gemini: string | null; ours: string | null; before: string | null }) {
  if (!gemini) return <p className="muted">Run “Find surfaces with Gemini” (or Compare) to also measure the wall color.</p>
  const chip = hexToLab(hex)
  const gap = (h: string) => Math.round(deltaE2000(hexToLab(h), chip))
  const rows: [string, string | null][] = [['Paint chip', hex], ['Walls before', before], ['Walls in Gemini’s picture', gemini], ['Walls in the app’s preview', ours]]
  return (
    <div>
      <ul className="gem-check">
        {rows.map(([label, h]) => h && (
          <li key={label}><span className="gem-chip" style={{ background: h }} /><span>{label}{label !== 'Paint chip' && <span className="muted"> · {describeDeltaE(gap(h))} to the chip (ΔE {gap(h)})</span>}</span></li>
        ))}
      </ul>
      <p className="muted">Average color of the whole wall area. Shadows and the room’s light make real walls look darker or warmer than the chip, so a perfect match isn’t expected; compare the two pictures against the chip by eye too.</p>
    </div>
  )
}
