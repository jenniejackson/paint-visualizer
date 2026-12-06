/**
 * Detection test page (lab.html): runs today's detection and the
 * experimental Segment Anything + SegFormer-B5 detection on one of your
 * photos and shows them side by side, with download sizes and timings.
 * It only reads photos; nothing in your rooms is changed.
 */
import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Photo } from '../projects/db'
import { detectSurfaces, fitLong, scalePixels, subscribeModels, modelStatus } from '../ml/client'
import { REGION_LABELS, REGION_TINTS, type RegionKind } from '../ml/regions'
import { drawMaskOverlay } from '../ui/maskOverlay'
import { useObjectUrl } from '../ui/useObjectUrl'
import type { LabMessage, LabRegion, LabRun } from './protocol'
import { GeminiTest } from './GeminiTest'

interface Shown { regions: LabRegion[]; trim: string; pieceMap?: Int32Array }
interface Step { stage: string; ms: number; detail?: string }

const MB = (b: number) => `${Math.round(b / 1e6)} MB`
const secs = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`)

export function Lab() {
  const photos = useLiveQuery(() => db.photos.toArray().then((all) => all.sort((a, b) => b.createdAt - a.createdAt)), [])
  const projects = useLiveQuery(() => db.projects.toArray(), [])
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [grid, setGrid] = useState(20)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [pixels, setPixels] = useState<{ mid: Uint8ClampedArray; mw: number; mh: number } | null>(null)
  const [now, setNow] = useState<Shown | null>(null)
  const [next, setNext] = useState<Shown | null>(null)
  const [steps, setSteps] = useState<{ now: Step[]; next: Step[] }>({ now: [], next: [] })
  const [downloads, setDownloads] = useState<Record<string, number>>({})
  const [devices, setDevices] = useState<Record<string, string>>({})
  const [outlines, setOutlines] = useState(false)
  const workerRef = useRef<Worker | null>(null)

  const nameOf = (p: Photo) => `${projects?.find((r) => r.id === p.projectId)?.name ?? 'Room'} · ${p.name}`

  async function compare() {
    if (!photo || busy) return
    setBusy(true); setError(''); setNow(null); setNext(null); setSteps({ now: [], next: [] })
    try {
      const bmp = await createImageBitmap(photo.edited ?? photo.working)
      const [mw, mh] = fitLong(bmp.width, bmp.height, 1024)
      const mid = scalePixels(bmp, mw, mh)
      setPixels({ mid, mw, mh })

      // 1. Today's detection (SegFormer-B2 and clean-up).
      setStatus('Running the app’s detection…')
      const unsub = subscribeModels(() => {
        const s = modelStatus('segment')
        if (s.total) setDownloads((d) => ({ ...d, 'App’s detection models': s.total }))
      })
      let t = performance.now()
      const old = await detectSurfaces(bmp, mw, mh)
      unsub()
      setSteps((s) => ({ ...s, now: [{ stage: 'Total (first run includes the download)', ms: performance.now() - t }] }))
      setDevices((d) => ({ ...d, 'App’s room model': old.device.kind === 'webgpu' ? 'WebGPU' : 'WebAssembly' }))
      setNow({ regions: old.regions, trim: old.trim.found ? `found (${old.trim.hex})` : `not found (${old.trim.reason})` })

      // 2. The new way.
      setStatus('Running the new detection… the first time downloads its models, so keep this page open.')
      const [iw, ih] = (() => { const s = Math.min(640 / Math.min(mw, mh), 1280 / Math.max(mw, mh)); return [Math.round(mw * s), Math.round(mh * s)] })()
      const input = scalePixels(bmp, iw, ih)
      const square = scalePixels(bmp, 1024, 1024)
      bmp.close()
      workerRef.current?.terminate()
      const w = new Worker(new URL('./lab.worker.ts', import.meta.url), { type: 'module' })
      workerRef.current = w
      t = performance.now()
      await new Promise<void>((resolve, reject) => {
        w.onmessage = (ev: MessageEvent<LabMessage>) => {
          const m = ev.data
          if (m.type === 'progress') {
            const label = m.model === 'names' ? 'New room model (SegFormer-B5)' : 'Outline model (Segment Anything 2.1 tiny)'
            setDownloads((d) => ({ ...d, [label]: m.total }))
            setStatus(`Downloading ${label}: ${MB(m.loaded)} of ${MB(m.total)}`)
          } else if (m.type === 'stage') {
            setSteps((s) => ({ ...s, next: [...s.next, { stage: m.stage, ms: m.ms, detail: m.detail }] }))
            setStatus(`${m.stage}: done`)
          } else if (m.type === 'working') {
            setStatus(m.text)
          } else if (m.type === 'device') {
            setDevices((d) => ({ ...d, [m.model === 'names' ? 'New room model' : 'Outline model']: m.device }))
          } else if (m.type === 'result') {
            setSteps((s) => ({ ...s, next: [...s.next, { stage: 'Total', ms: performance.now() - t, detail: `${m.pieces} pieces` }] }))
            setNext({ regions: m.regions, trim: m.trim.found ? `found (${m.trim.hex})` : `not found (${m.trim.reason})`, pieceMap: m.pieceMap })
            resolve()
          } else reject(new Error(m.error))
        }
        w.onerror = (e) => { e.preventDefault(); reject(new Error(e.message || 'The test stopped unexpectedly (often: not enough memory).')) }
        const msg: LabRun = { type: 'run', input, iw, ih, mid: mid.slice(), mw, mh, square, grid }
        w.postMessage(msg, [input.buffer, msg.mid.buffer, square.buffer])
      })
      w.terminate()
      workerRef.current = null
      setStatus('')
    } catch (err) {
      console.error(err)
      const msg = err instanceof Error ? err.message : String(err)
      setError(/fetch|network|load/i.test(msg) ? `Couldn't download the models (${msg}). Check the internet connection and try again.` : msg)
      setStatus('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="lab">
      <header>
        <a href="./" className="lab-back">Back to the app</a>
        <h1>Detection test</h1>
        <p className="muted">
          Runs the app’s detection and this page’s copy of it (for trying changes) on one of your photos, side by
          side, with the time each step takes. Comparing runs on this device. The first run downloads about 260 MB
          with WebGPU (about 165 MB without), once; after that it’s kept in the browser. Your rooms aren’t changed.
        </p>
      </header>

      <section>
        <h2>1. Pick a photo</h2>
        {photos === undefined ? <p className="muted">Loading your photos…</p>
          : photos.length === 0 ? <p className="muted">No photos yet. Add one in the app first.</p>
          : <div className="lab-photos">{photos.map((p) => <Thumb key={p.id} photo={p} label={nameOf(p)} selected={photo?.id === p.id} onPick={() => setPhoto(p)} />)}</div>}
      </section>

      <section>
        <h2>2. Compare</h2>
        <label className="lab-row">
          Detail
          <select value={grid} onChange={(e) => setGrid(Number(e.target.value))} disabled={busy}>
            <option value={16}>Normal (256 prompts, faster)</option>
            <option value={20}>High (400 prompts)</option>
            <option value={28}>Highest (784 prompts, slow)</option>
          </select>
        </label>
        <button className="lab-go" onClick={compare} disabled={!photo || busy}>{busy ? 'Working…' : 'Compare'}</button>
        {status && <p className="muted" role="status">{status}</p>}
        {error && <p className="lab-error" role="alert">Something went wrong: {error}</p>}
      </section>

      {pixels && (now || next) && (
        <section>
          <h2>3. Results</h2>
          <label className="lab-row"><input type="checkbox" checked={outlines} onChange={(e) => setOutlines(e.target.checked)} /> Show the outlines</label>
          <div className="lab-results">
            <Result title="In the app" shown={now} px={pixels} outlines={false} failed={!busy && !now} />
            <Result title="Test copy" shown={next} px={pixels} outlines={outlines} failed={!busy && !next} />
          </div>
        </section>
      )}

      {(steps.now.length > 0 || steps.next.length > 0) && (
        <section>
          <h2>Times and downloads</h2>
          <table className="lab-table">
            <tbody>
              {steps.now.map((s, i) => <tr key={'a' + i}><td>App: {s.stage}</td><td>{secs(s.ms)}</td></tr>)}
              {steps.next.map((s, i) => <tr key={'b' + i}><td>Test copy: {s.stage}{s.detail ? ` (${s.detail})` : ''}</td><td>{secs(s.ms)}</td></tr>)}
              {Object.entries(downloads).map(([k, v]) => <tr key={k}><td>Download: {k}</td><td>{MB(v)}</td></tr>)}
              {Object.entries(devices).map(([k, v]) => <tr key={k}><td>Runs on: {k}</td><td>{v}</td></tr>)}
            </tbody>
          </table>
          <p className="muted">Downloads only happen the first time; later runs only take the time to work.</p>
        </section>
      )}
      <GeminiTest photo={photo} appRegions={now?.regions ?? null} />
    </main>
  )
}

function Thumb({ photo, label, selected, onPick }: { photo: Photo; label: string; selected: boolean; onPick: () => void }) {
  const url = useObjectUrl(photo.thumb)
  return (
    <button className="lab-thumb" aria-pressed={selected} onClick={onPick} title={label}>
      {url && <img src={url} alt="" />}
      <span>{label}</span>
    </button>
  )
}

function Result({ title, shown, px, outlines, failed }: { title: string; shown: Shown | null; px: { mid: Uint8ClampedArray; mw: number; mh: number }; outlines: boolean; failed: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    c.width = px.mw; c.height = px.mh
    const ctx = c.getContext('2d')!
    ctx.putImageData(new ImageData(new Uint8ClampedArray(px.mid), px.mw, px.mh), 0, 0)
    if (!shown) return
    const layers = shown.regions.map((r) => ({ data: r.mask, tint: REGION_TINTS[r.kind], alpha: 0.55, outline: true }))
    ctx.drawImage(drawMaskOverlay(layers, px.mw, px.mh), 0, 0)
    if (outlines && shown.pieceMap) {
      const img = ctx.getImageData(0, 0, px.mw, px.mh)
      const m = shown.pieceMap, w = px.mw
      for (let i = 0; i < m.length; i++) {
        const x = i % w
        if ((x < w - 1 && m[i] !== m[i + 1]) || (i + w < m.length && m[i] !== m[i + w])) {
          img.data[i * 4] = 255; img.data[i * 4 + 1] = 255; img.data[i * 4 + 2] = 255
        }
      }
      ctx.putImageData(img, 0, 0)
    }
  }, [shown, px, outlines])
  return (
    <figure className="lab-result">
      <figcaption><strong>{title}</strong>{!shown && <span className="muted"> · {failed ? 'didn’t finish' : 'working…'}</span>}</figcaption>
      <canvas ref={ref} />
      {shown && (
        <ul className="lab-legend">
          {shown.regions.map((r) => <li key={r.kind}><Swatch kind={r.kind} /> {REGION_LABELS[r.kind]} {Math.round(r.area * 100)}%</li>)}
          <li className="muted">Trim: {shown.trim}</li>
        </ul>
      )}
    </figure>
  )
}

function Swatch({ kind }: { kind: RegionKind }) {
  const [r, g, b] = REGION_TINTS[kind]
  return <span className="lab-swatch" style={{ background: `rgb(${r} ${g} ${b})` }} />
}
