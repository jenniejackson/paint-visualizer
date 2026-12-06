import { useCallback, useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Photo } from '../projects/db'
import { repo } from '../projects/repo'
import { UploadPanel } from '../photo/UploadPanel'
import { usePhotoImage } from '../photo/usePhotoImage'
import { Viewer, type ViewerHandle } from '../viewer/Viewer'
import type { Point } from '../viewer/transform'
import { gainsFromSample, grayWorldGains } from '../color/whiteBalance'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { PhotoTip } from '../ui/PhotoTip'
import { IconBack, IconDrop, IconFit, IconMinus, IconPlus, IconSwatches, IconTrash } from '../ui/icons'
import { ColorPanel, type ColorTab } from '../colors/ColorPanel'
import { sampleAverage } from '../color/sample'
import { rgbToHex } from '../color/lab'
import { useObjectUrl } from '../ui/useObjectUrl'
import { navigate } from './router'
import { WhiteBalancePanel } from './WhiteBalancePanel'
import { SAMPLE_MESSAGES } from './sampleMessages'

export function ProjectScreen({ projectId, photoId }: { projectId: string; photoId?: string }) {
  const project = useLiveQuery(() => db.projects.get(projectId), [projectId], null)
  const photos = useLiveQuery(() => repo.listPhotos(projectId), [projectId])
  const selected = photos?.find((p) => p.id === photoId) ?? photos?.[0]

  const select = useCallback((id: string) => navigate({ name: 'project', projectId, photoId: id }, true), [projectId])

  if (project === undefined) {
    return (
      <div className="screen centered">
        <p>This room no longer exists.</p>
        <a className="btn" href="#/">Back to rooms</a>
      </div>
    )
  }

  return (
    <div className="screen project">
      <header className="topbar">
        <a className="icon-btn" href="#/" aria-label="Back to rooms"><IconBack /></a>
        {project && <RoomName id={project.id} name={project.name} />}
      </header>

      {photos && photos.length === 0 && (
        <main className="project-empty">
          <UploadPanel projectId={projectId} onImported={(p) => select(p.id)} />
        </main>
      )}

      {photos && photos.length > 0 && (
        <div className="project-body">
          <aside className="photo-rail" aria-label="Photos in this room">
            <ul className="photo-list">
              {photos.map((p) => (
                <PhotoThumb key={p.id} photo={p} active={p.id === selected?.id} onSelect={() => select(p.id)} />
              ))}
            </ul>
            <UploadPanel projectId={projectId} onImported={(p) => select(p.id)} compact />
            <details className="rail-tip">
              <summary>Photo tips</summary>
              <PhotoTip />
            </details>
          </aside>
          {selected && <PhotoWorkspace key={selected.id} photo={selected} onDeleted={() => navigate({ name: 'project', projectId }, true)} />}
        </div>
      )}
    </div>
  )
}

function RoomName({ id, name }: { id: string; name: string }) {
  const [value, setValue] = useState(name)
  useEffect(() => setValue(name), [name])
  return (
    <input
      className="room-name"
      aria-label="Room name"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => (value.trim() ? repo.renameProject(id, value) : setValue(name))}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  )
}

function PhotoThumb({ photo, active, onSelect }: { photo: Photo; active: boolean; onSelect: () => void }) {
  const url = useObjectUrl(photo.thumb)
  return (
    <li>
      <button type="button" className={active ? 'photo-thumb active' : 'photo-thumb'} onClick={onSelect} aria-pressed={active} aria-label={photo.name}>
        {url && <img src={url} alt="" />}
        {photo.kind === 'panorama' && <span className="badge">Pano</span>}
      </button>
    </li>
  )
}

/** Colour panel state that carries over when switching photos in a room. */
let colorUi: { open: boolean; tab: ColorTab; hex: string } = { open: false, tab: 'browse', hex: '' }

function PhotoWorkspace({ photo, onDeleted }: { photo: Photo; onDeleted: () => void }) {
  // `undefined` while loading; `{ wb: undefined }` once loaded if the step hasn't been done yet.
  const wbRow = useLiveQuery(async () => ({ wb: await repo.getWhiteBalance(photo.id) }), [photo.id])
  const wb = wbRow?.wb
  const { image, error } = usePhotoImage(photo, wb)
  const viewer = useRef<ViewerHandle>(null)
  const [wbOpenState, setWbOpen] = useState<boolean | null>(null)
  // When the settings first load, open the panel if the step hasn't been done yet.
  const wbLoaded = wbRow !== undefined
  const wbStepPending = wbLoaded && wb === undefined
  useEffect(() => {
    if (wbLoaded) setWbOpen((open) => open ?? wbStepPending)
  }, [wbLoaded, wbStepPending])
  const wbOpen = wbOpenState ?? wbStepPending
  const [wbMessage, setWbMessage] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [colorsOpenState, setColorsOpen] = useState(colorUi.open)
  // The white-balance step (e.g. for a new photo) takes the space while it's open.
  const colorsOpen = colorsOpenState && !wbOpen
  const [colorTab, setColorTab] = useState<ColorTab>(colorUi.tab)
  const [matchHex, setMatchHex] = useState(colorUi.hex)
  const [picking, setPicking] = useState(false)
  const [pickPoint, setPickPoint] = useState<Point | null>(null)
  useEffect(() => { colorUi = { open: colorsOpenState, tab: colorTab, hex: matchHex } }, [colorsOpenState, colorTab, matchHex])

  const openColors = () => { setWbOpen(false); setColorsOpen(true) }
  const pickColor = useCallback(
    (p: Point) => {
      if (!image) return
      const ctx = image.display.getContext('2d', { willReadFrequently: true })
      const r = 2, x0 = Math.floor(p.x) - r, y0 = Math.floor(p.y) - r
      if (!ctx || p.x < 0 || p.y < 0 || p.x >= image.display.width || p.y >= image.display.height) return
      // Read only the small area around the tap from the photo as shown (with any white-balance correction).
      const patch = ctx.getImageData(x0, y0, 2 * r + 1, 2 * r + 1)
      const rgb = sampleAverage({ width: patch.width, height: patch.height, data: patch.data }, r, r, r)
      if (!rgb) return
      setMatchHex(rgbToHex(rgb))
      setPickPoint({ x: p.x, y: p.y })
      setPicking(false)
    },
    [image],
  )

  const sampling = wbOpen || picking
  const onTap = useCallback(
    (p: Point) => {
      if (!image) return
      if (picking) return pickColor(p)
      if (p.x < 0 || p.y < 0 || p.x >= image.base.width || p.y >= image.base.height) {
        setWbMessage(SAMPLE_MESSAGES.empty)
        return
      }
      const res = gainsFromSample(image.base, p.x, p.y, 4)
      if (!res.ok) {
        setWbMessage(SAMPLE_MESSAGES[res.reason])
        return
      }
      setWbMessage(null)
      void repo.setWhiteBalance(photo.id, { mode: 'sample', gains: res.gains, enabled: true, samplePoint: { x: p.x, y: p.y } })
    },
    [image, photo.id, picking, pickColor],
  )

  const drawOverlay = useCallback(
    (ctx: CanvasRenderingContext2D, _v: unknown, toScreen: (p: Point) => Point) => {
      if (colorsOpen && colorTab === 'match' && pickPoint && !wbOpen) {
        const s = toScreen(pickPoint)
        ctx.lineWidth = 3
        ctx.fillStyle = matchHex
        ctx.strokeStyle = '#fff'
        ctx.beginPath(); ctx.arc(s.x, s.y - 30, 16, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
        ctx.lineWidth = 1.5
        ctx.strokeStyle = 'rgba(0,0,0,0.55)'
        ctx.beginPath(); ctx.arc(s.x, s.y - 30, 17.5, 0, Math.PI * 2); ctx.stroke()
        ctx.beginPath(); ctx.arc(s.x, s.y, 4, 0, Math.PI * 2); ctx.stroke()
        ctx.strokeStyle = '#fff'
        ctx.beginPath(); ctx.arc(s.x, s.y, 2.5, 0, Math.PI * 2); ctx.stroke()
        return
      }
      if (!wbOpen || !wb || wb.mode !== 'sample' || !wb.samplePoint) return
      const s = toScreen(wb.samplePoint)
      ctx.lineWidth = 2
      ctx.strokeStyle = 'rgba(0,0,0,0.6)'
      ctx.beginPath(); ctx.arc(s.x, s.y, 11, 0, Math.PI * 2); ctx.stroke()
      ctx.strokeStyle = '#fff'
      ctx.beginPath(); ctx.arc(s.x, s.y, 9, 0, Math.PI * 2); ctx.stroke()
    },
    [wbOpen, wb, colorsOpen, colorTab, pickPoint, matchHex],
  )

  const wbApplied = wb && wb.mode !== 'none'

  return (
    <main className="workspace">
      <div className="toolbar" role="toolbar" aria-label="Photo tools">
        <div className="toolgroup">
          <button type="button" className="icon-btn" aria-label="Zoom out" onClick={() => viewer.current?.zoomOut()}><IconMinus /></button>
          <button type="button" className="icon-btn" aria-label="Fit to screen" onClick={() => viewer.current?.fit()}><IconFit /></button>
          <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => viewer.current?.zoomIn()}><IconPlus /></button>
        </div>
        <div className="toolgroup">
          {wbApplied && !wbOpen && (
            <label className="switch">
              <input
                type="checkbox"
                checked={wb.enabled}
                onChange={(e) => repo.setWhiteBalance(photo.id, { ...wb, enabled: e.target.checked })}
              />
              <span>Color correction</span>
            </label>
          )}
          {!wbOpen && (
            <button type="button" className="btn" onClick={() => { setWbMessage(null); setPicking(false); setColorsOpen(false); setWbOpen(true) }}>
              <IconDrop /> White balance
            </button>
          )}
          <button type="button" className={colorsOpen ? 'btn btn-primary' : 'btn'} aria-pressed={colorsOpen}
            onClick={() => (colorsOpen ? (setColorsOpen(false), setPicking(false)) : openColors())}>
            <IconSwatches /> Colors
          </button>
          <button type="button" className="icon-btn" aria-label="Delete photo" onClick={() => setConfirmDelete(true)}><IconTrash /></button>
        </div>
      </div>

      <div className="work-area">
      <div className="stage">
        <Viewer
          ref={viewer}
          source={image?.display ?? null}
          imageSize={image ? { width: image.base.width, height: image.base.height } : null}
          version={image?.version}
          onTap={sampling ? onTap : undefined}
          drawOverlay={drawOverlay}
          cursor={sampling ? 'crosshair' : undefined}
          label={`Photo: ${photo.name}`}
        />
        {!image && !error && <div className="stage-status" role="status">Loading photo…</div>}
        {error && <div className="stage-status error" role="alert">{error}</div>}
        {picking && <div className="stage-hint" role="status">Tap the photo to pick a color</div>}
      </div>

      {colorsOpen && (
        <ColorPanel
          tab={colorTab}
          onTab={(t) => { setColorTab(t); if (t !== 'match') setPicking(false) }}
          matchHex={matchHex}
          onMatchHex={setMatchHex}
          picking={picking}
          canPick={!!image}
          onPick={() => setPicking((p) => !p)}
          onClose={() => { setColorsOpen(false); setPicking(false) }}
        />
      )}
      </div>

      {wbOpen && (
        <WhiteBalancePanel
          wb={wb}
          message={wbMessage}
          onAuto={() => {
            if (!image) return
            setWbMessage(null)
            void repo.setWhiteBalance(photo.id, { mode: 'auto', gains: grayWorldGains(image.base), enabled: true })
          }}
          onSkip={() => { void repo.setWhiteBalance(photo.id, { mode: 'none' }); setWbOpen(false) }}
          onRemove={() => { setWbMessage(null); void repo.setWhiteBalance(photo.id, { mode: 'none' }) }}
          onDone={() => { if (!wb) void repo.setWhiteBalance(photo.id, { mode: 'none' }); setWbOpen(false) }}
        />
      )}

      <ConfirmDialog
        open={confirmDelete}
        title="Delete this photo?"
        message="It will be removed from this room on this device."
        confirmLabel="Delete photo"
        danger
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          setConfirmDelete(false)
          await repo.deletePhoto(photo.id)
          onDeleted()
        }}
      />
    </main>
  )
}
