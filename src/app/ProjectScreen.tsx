import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Photo } from '../projects/db'
import { repo } from '../projects/repo'
import { UploadPanel } from '../photo/UploadPanel'
import { usePhotoImage } from '../photo/usePhotoImage'
import { Viewer, type HandleDrag, type PointerTool, type ViewerHandle } from '../viewer/Viewer'
import type { Point } from '../viewer/transform'
import { gainsFromSample, grayWorldGains } from '../color/whiteBalance'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { PhotoTip } from '../ui/PhotoTip'
import { IconBack, IconBookmark, IconBroom, IconDice, IconDrop, IconFit, IconMinus, IconPalette, IconPlus, IconRoller, IconRotate, IconSwatches, IconTrash } from '../ui/icons'
import { ColorPanel, type ColorTab } from '../colors/ColorPanel'
import { sampleAverage } from '../color/sample'
import { rgbToHex } from '../color/lab'
import { useObjectUrl } from '../ui/useObjectUrl'
import { navigate } from './router'
import { WhiteBalancePanel } from './WhiteBalancePanel'
import { SAMPLE_MESSAGES } from './sampleMessages'
import { useCatalog } from '../catalog/useCatalog'
import type { Surface } from '../projects/db'
import { usePaintController } from '../paint/usePaintController'
import { SurfacesPanel } from '../paint/SurfacesPanel'
import { colorOf } from '../paint/surfaceColor'
import { MAX_BRUSH, MIN_BRUSH, ToolDock, type ShapeMode, type Tool } from '../paint/ToolDock'
import { CompareButtons, SplitDivider } from '../paint/CompareControls'
import { LightingControl } from '../paint/LightingControl'
import { LIGHTING_PRESETS, lightingGains } from '../color/lighting'
import { pressureRadius, type Pt } from '../mask'
import { useDetection } from '../paint/useDetection'
import { SuggestionsPanel, type Assignment } from '../paint/SuggestionsPanel'
import { DetectStatus } from '../paint/DetectStatus'
import { PAINTED_BY_DEFAULT, REGION_KINDS, REGION_LABELS, REGION_TINTS, type RegionKind } from '../ml/regions'
import { useTapSelect } from '../ml/useTapSelect'
import { pieceAt, pieceKind, pieceMask } from '../ml/relabel'
import { downloadText, useModelStatus } from '../ml/useModelStatus'
import { drawMaskOverlay } from '../ui/maskOverlay'
import { CleanupPanel } from '../cleanup/CleanupPanel'
import { CleanupDock, type CleanupTool } from '../cleanup/CleanupDock'
import { useCleanup } from '../cleanup/useCleanup'
import { releaseCleanup } from '../cleanup/client'
import { useHarmony } from '../harmony/useHarmony'
import { HarmonyPanel, kindOf } from '../harmony/HarmonyPanel'
import type { Palette } from '../harmony/palettes'
import { createPortal } from 'react-dom'
import { SchemesPanel } from '../schemes/SchemesPanel'
import { CompareView } from '../schemes/CompareView'
import { FinalView } from '../schemes/FinalView'
import { ShoppingList } from '../schemes/ShoppingList'
import type { Scheme } from '../projects/db'
import { schemeMatches } from '../projects/repo'

export function ProjectScreen({ projectId, photoId }: { projectId: string; photoId?: string }) {
  const project = useLiveQuery(() => db.projects.get(projectId), [projectId], null)
  const photos = useLiveQuery(() => repo.listPhotos(projectId), [projectId])
  const selected = photos?.find((p) => p.id === photoId) ?? photos?.[0]

  const select = useCallback((id: string) => navigate({ name: 'project', projectId, photoId: id }, true), [projectId])
  // Every room starts with Walls, Trim, Ceiling and Doors.
  useEffect(() => { void repo.ensureSurfaces(projectId) }, [projectId])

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

type PanelKind = 'colors' | 'paint' | 'detect' | 'cleanup' | 'ideas' | 'schemes' | null

/** Panel and tool state that carries over when switching photos in a room. */
let workspaceUi: { panel: PanelKind; tab: ColorTab; hex: string; tool: Tool; brush: number; shapeMode: ShapeMode; cleanupTool: CleanupTool } = {
  panel: null, tab: 'browse', hex: '', tool: 'select', brush: 40, shapeMode: 'add', cleanupTool: 'select',
}
/** Tint for the tap-to-select preview. */
const SELECT_TINT: [number, number, number] = [47, 111, 159]
/** Detected regions are added in this order, so later ones (trim) win where they overlap. */
const APPLY_ORDER: RegionKind[] = ['walls', 'ceiling', 'floor', 'window', 'cabinets', 'door', 'trim']
const KIND_FOR_REGION: Partial<Record<RegionKind, string>> = { walls: 'walls', ceiling: 'ceiling', door: 'door', trim: 'trim' }
/** Simulated lighting chosen per room, kept while switching photos (for this visit). */
const roomLight = new Map<string, number>()

/** Once an Apple Pencil is used, fingers move the photo and only the pencil paints (like drawing apps). */
let pencilSeen = false

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

function PhotoWorkspace({ photo, onDeleted }: { photo: Photo; onDeleted: () => void }) {
  // `undefined` while loading; `{ wb: undefined }` once loaded if the step hasn't been done yet.
  const wbRow = useLiveQuery(async () => ({ wb: await repo.getWhiteBalance(photo.id) }), [photo.id])
  const wb = wbRow?.wb
  // Clutter removed from this photo (`undefined` while loading).
  const cleanupRow = useLiveQuery(async () => ({ c: (await repo.getCleanup(photo.id)) ?? null }), [photo.id])
  const { image, error } = usePhotoImage(photo, wb, cleanupRow?.c)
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
  const [panelState, setPanel] = useState<PanelKind>(workspaceUi.panel === 'detect' ? null : workspaceUi.panel)
  // The white-balance step (e.g. for a new photo) takes the space while it's open.
  const panel = wbOpen ? null : panelState
  const [colorTab, setColorTab] = useState<ColorTab>(workspaceUi.tab)
  const [matchHex, setMatchHex] = useState(workspaceUi.hex)
  const [picking, setPicking] = useState(false)
  const [pickPoint, setPickPoint] = useState<Point | null>(null)

  // ----- paint state -----
  const { catalog } = useCatalog()
  const surfaces = useLiveQuery(() => repo.listSurfaces(photo.projectId), [photo.projectId], [] as Surface[])
  const paint = usePaintController(photo.id, image)
  // ----- saved schemes, compare, final room view, shopping list -----
  const schemes = useLiveQuery(() => repo.listSchemes(photo.projectId), [photo.projectId], [] as Scheme[])
  const roomPhotos = useLiveQuery(() => repo.listPhotos(photo.projectId), [photo.projectId], [] as Photo[])
  const roomName = useLiveQuery(async () => (await db.projects.get(photo.projectId))?.name ?? 'Room', [photo.projectId], 'Room')
  const [overlay, setOverlay] = useState<'compare' | 'final' | 'shopping' | null>(null)
  const roomSaved = schemes.some((s) => schemeMatches(s, surfaces))
  /** Save a palette that's on the room (e.g. a Surprise me one) as a scheme named after it. */
  const savePalette = (p: Palette) => {
    const base = `${p.walls.name} (${kindOf(p).toLowerCase()})`
    const taken = new Set(schemes.map((s) => s.name))
    let name = base
    for (let i = 2; taken.has(name); i++) name = `${base} ${i}`
    void repo.saveScheme(photo.projectId, name)
  }
  const [activeId, setActiveId] = useState<string | null>(null)
  const [assigning, setAssigning] = useState<Surface | null>(null)
  // While choosing a colour, the colour being looked at is shown on the surface.
  const [preview, setPreview] = useState<string | null>(null)
  useEffect(() => { if (!assigning) setPreview(null) }, [assigning])
  const [tool, setTool] = useState<Tool>(workspaceUi.tool)
  const [brush, setBrush] = useState(workspaceUi.brush)
  const [shapeMode, setShapeMode] = useState<ShapeMode>(workspaceUi.shapeMode)
  const [shape, setShape] = useState<Pt[]>([])
  const [compare, setCompare] = useState(false)
  const [split, setSplit] = useState(0.5)
  const [holdBefore, setHoldBefore] = useState(false)
  const [lightIndex, setLightIndex] = useState(() => roomLight.get(photo.projectId) ?? 0)
  const [pencilHint, setPencilHint] = useState(false)
  const [cleanupTool, setCleanupTool] = useState<CleanupTool>(workspaceUi.cleanupTool)
  const [holdOriginal, setHoldOriginal] = useState(false)
  const hover = useRef<{ p: Point; scale: number } | null>(null)
  useEffect(() => {
    workspaceUi = { panel: panelState, tab: colorTab, hex: matchHex, tool, brush, shapeMode, cleanupTool }
  }, [panelState, colorTab, matchHex, tool, brush, shapeMode, cleanupTool])

  const editing = panel === 'paint' && !!activeId && !!paint
  const cleaning = panel === 'cleanup' && !!image
  const activeSurface = surfaces.find((s) => s.id === activeId) ?? null

  // ----- automatic detection -----
  // Never take over the screen while the white-balance step is open.
  const wbOpenRef = useRef(wbOpen)
  wbOpenRef.current = wbOpen
  const showSuggestions = useCallback(() => { if (!wbOpenRef.current) setPanel('detect') }, [])
  const detection = useDetection(photo, image, paint, wbLoaded && !wbOpen, showSuggestions)
  const detected = detection.masks
  const [assignment, setAssignment] = useState<Assignment>({})
  const [focusRegion, setFocusRegion] = useState<RegionKind | null>(null)
  // Default: walls, ceiling, doors and trim go to the matching surfaces; the rest aren't painted.
  useEffect(() => {
    if (!detected) return
    setAssignment((prev) => {
      const next: Assignment = {}
      for (const m of detected) {
        const match = surfaces.find((s) => s.kind === KIND_FOR_REGION[m.kind])
        next[m.kind] = prev[m.kind] && (prev[m.kind] === 'none' || prev[m.kind] === 'new' || surfaces.some((s) => s.id === prev[m.kind]))
          ? prev[m.kind]
          : PAINTED_BY_DEFAULT.includes(m.kind) && match ? match.id : 'none'
      }
      return next
    })
  }, [detected, surfaces])
  // Tap-to-fix: the piece of the photo last tapped while reviewing, and what it's in now.
  const [tappedPiece, setTappedPiece] = useState<Uint8Array | null>(null)
  useEffect(() => { if (panel !== 'detect') setTappedPiece(null) }, [panel])
  useEffect(() => setTappedPiece(null), [photo.id, detection.record?.createdAt])
  const tappedKind = useMemo(() => (tappedPiece && detected ? pieceKind(detected, tappedPiece) : null), [tappedPiece, detected])
  const fixing = panel === 'detect' && !!detection.pieces && !!detected
  const suggestOverlay = useMemo(() => {
    if (panel !== 'detect' || !detected || !image) return null
    const layers = detected
      .filter((m) => (assignment[m.kind] ?? 'none') !== 'none' || focusRegion === m.kind || (tappedPiece && tappedKind === m.kind))
      .map((m) => ({ data: m.data, tint: REGION_TINTS[m.kind], alpha: focusRegion && focusRegion !== m.kind ? 0.12 : 0.45, outline: focusRegion === m.kind }))
    if (tappedPiece) layers.push({ data: tappedPiece, tint: [255, 255, 255] as [number, number, number], alpha: 0.3, outline: true })
    return drawMaskOverlay(layers, image.base.width, image.base.height)
  }, [panel, detected, assignment, focusRegion, image, tappedPiece, tappedKind])
  // Masks for surfaces created by "Use these" are added once those surfaces reach the paint state.
  const pendingNew = useRef<{ surfaceId: string; data: Uint8Array }[]>([])
  useEffect(() => {
    if (!paint || !pendingNew.current.length) return
    const ready = pendingNew.current.filter((e) => surfaces.some((s) => s.id === e.surfaceId))
    if (!ready.length) return
    pendingNew.current = pendingNew.current.filter((e) => !ready.includes(e))
    // After this render's effects, so the paint state already knows the new surfaces.
    setTimeout(() => paint.applyMasks(ready), 0)
  }, [paint, surfaces])
  const applySuggestions = async () => {
    if (!paint || !detected) return
    const now: { surfaceId: string; data: Uint8Array }[] = []
    const later: typeof now = []
    for (const kind of APPLY_ORDER) {
      const m = detected.find((d) => d.kind === kind)
      const target = assignment[kind] ?? 'none'
      if (!m || target === 'none') continue
      if (target === 'new') later.push({ surfaceId: (await repo.addSurface(photo.projectId, REGION_LABELS[kind])).id, data: m.data })
      else now.push({ surfaceId: target, data: m.data })
    }
    paint.applyMasks(now)
    pendingNew.current.push(...later)
    void repo.setDetectionStatus(photo.id, 'applied')
    setFocusRegion(null)
    setActiveId(null)
    setPanel('paint')
  }

  // ----- colour ideas -----
  const harmony = useHarmony({ projectId: photo.projectId, photo, image, catalog, surfaces, detected, active: panel === 'ideas' })
  const [ideasAdding, setIdeasAdding] = useState<{ label: string } | null>(null)
  const { setRepicking: setIdeasRepick, repickAt: ideasRepickAt } = harmony
  useEffect(() => { if (panel !== 'ideas') { setIdeasAdding(null); setIdeasRepick(null) } }, [panel, setIdeasRepick])
  const ideasAddingOn = !!ideasAdding
  const ideasSelecting = panel === 'ideas' && !!ideasAdding && !!image
  const ideasRepicking = panel === 'ideas' && !!harmony.repicking && !!image
  const [surpriseHint, setSurpriseHint] = useState<string | null>(null)
  useEffect(() => {
    if (!surpriseHint) return
    const t = setTimeout(() => setSurpriseHint(null), 3500)
    return () => clearTimeout(t)
  }, [surpriseHint])
  const surpriseMe = () => showSurprise(harmony.surpriseMe())
  const stepSurprise = (dir: -1 | 1) => showSurprise(harmony.stepSurprise(dir))
  const showSurprise = (p: ReturnType<typeof harmony.surpriseMe>) => {
    if (!p) return
    const walls = surfaces.find((s) => s.kind === 'walls')
    setSurpriseHint(walls && paint && !paint.hasArea(walls.id)
      ? `Walls: ${p.walls.name}. Mark the walls in Paint to see it.`
      : `Walls: ${p.walls.name}, door: ${p.door.name}`)
  }

  // ----- tap to select -----
  const selectingTool = editing && tool === 'select'
  const cleanSelecting = cleaning && cleanupTool === 'select'
  const select = useTapSelect({
    key: image ? `${photo.id}:${image.version}` : null,
    source: image?.display ?? null,
    width: image?.base.width ?? 0,
    height: image?.base.height ?? 0,
    active: selectingTool || cleanSelecting || ideasSelecting,
  })
  const [selectInclude, setSelectInclude] = useState(true)
  const selectStatus = useModelStatus('select')
  const selectOverlay = useMemo(
    () => (select.mask && image ? drawMaskOverlay([{ data: select.mask, tint: SELECT_TINT, alpha: 0.45, outline: true }], image.base.width, image.base.height) : null),
    [select.mask, image],
  )
  const clearSelection = select.clear
  useEffect(() => { clearSelection(); setSelectInclude(true) }, [activeId, panel, ideasAddingOn, clearSelection])

  // ----- clean up -----
  const cleanup = useCleanup(photo.id, image, cleaning ? select.mask : null, clearSelection)
  // The model takes a lot of memory: free it when the clean-up tools close (the file stays cached).
  useEffect(() => { if (panel !== 'cleanup') releaseCleanup() }, [panel])
  useEffect(() => { if (!cleaning) setHoldOriginal(false) }, [cleaning])
  useEffect(() => { viewer.current?.redraw() }, [cleanup.version])
  // An outline that arrives after leaving Tap (it can take a few seconds on iPad) becomes marks too,
  // so the eraser and brush work on it.
  const { keepSelection } = cleanup
  useEffect(() => {
    if (cleaning && cleanupTool !== 'select' && select.mask && keepSelection()) { clearSelection(); setSelectInclude(true) }
  }, [cleaning, cleanupTool, select.mask, keepSelection, clearSelection])
  // Leaving Tap keeps its outline as marks, so the brush can add to it and the eraser trim it.
  const switchCleanupTool = (t: CleanupTool) => {
    if (t !== 'select' && cleanup.keepSelection()) { clearSelection(); setSelectInclude(true) }
    setCleanupTool(t)
  }
  useEffect(() => { viewer.current?.redraw() }, [suggestOverlay, selectOverlay, select.points])
  const selectStatusText = select.state === 'preparing'
    ? (downloadText(selectStatus) ? `Downloading Select, ${downloadText(selectStatus)} (first time only)` : 'Getting the photo ready…')
    : select.state === 'error' ? select.error
    : select.state === 'working' && !select.mask ? 'Selecting…'
    : null

  // Keep the controller in sync with surface colours and the surface being edited.
  const paintSpecs = useMemo(
    () => surfaces.map((s) => ({
      id: s.id,
      hex: (assigning?.id === s.id && preview) || colorOf(catalog, s)?.hex,
      sheen: s.sheen,
      hidden: s.hidden && assigning?.id !== s.id,
    })),
    [surfaces, catalog, assigning, preview],
  )
  useEffect(() => { paint?.setSurfaces(paintSpecs) }, [paint, paintSpecs])
  useEffect(() => { paint?.setActive(panel === 'paint' || assigning ? activeId : null) }, [paint, panel, activeId, assigning])
  useEffect(() => {
    if (!paint) return
    paint.setRedraw(() => viewer.current?.redraw())
  }, [paint])
  useEffect(() => { if (activeId && !surfaces.some((s) => s.id === activeId)) setActiveId(null) }, [surfaces, activeId])
  useEffect(() => setShape([]), [activeId, tool, panel])

  const openPanel = (k: PanelKind) => {
    if (k) setWbOpen(false)
    setPanel(k)
    setPicking(false)
    setAssigning(null)
  }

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

  const previewColor = useCallback((c: { hex: string } | null) => setPreview(c?.hex ?? null), [])

  const finishShape = useCallback((pts: Pt[]) => {
    if (paint && pts.length >= 3) paint.applyPolygon(pts, shapeMode)
    setShape([])
  }, [paint, shapeMode])

  const shaping = editing && tool === 'shape'
  const [dragCorner, setDragCorner] = useState(-1)
  const shapeHandles = useMemo<HandleDrag | undefined>(() => {
    if (!shaping || !image || !shape.length) return undefined
    const { width, height } = image.base
    return {
      hit: (p, scale) => {
        // Nearest corner within a finger's reach.
        let best = -1, bestD = 22
        shape.forEach((c, i) => {
          const d = Math.hypot(c.x - p.x, c.y - p.y) * scale
          if (d < bestD) { best = i; bestD = d }
        })
        return best
      },
      move: (i, p) => {
        setDragCorner(i)
        const x = Math.min(width, Math.max(0, p.x)), y = Math.min(height, Math.max(0, p.y))
        setShape((s) => s.map((c, j) => (j === i ? { x, y } : c)))
      },
      end: () => setDragCorner(-1),
    }
  }, [shaping, image, shape])
  const sampling = wbOpen || picking
  const addSelectPoint = select.addPoint
  const onTap = useCallback(
    (p: Point, scale: number) => {
      if (!image) return
      if (fixing && detection.pieces) {
        const id = pieceAt(detection.pieces, image.base.width, image.base.height, p.x, p.y)
        setTappedPiece(id < 0 ? null : pieceMask(detection.pieces, image.base.width, image.base.height, id))
        return
      }
      if (picking) return pickColor(p)
      if (ideasRepicking) return ideasRepickAt(p)
      if (selectingTool || cleanSelecting || ideasSelecting) return addSelectPoint(p, selectInclude)
      if (shaping) {
        const first = shape[0]
        if (first && shape.length >= 3 && Math.hypot(first.x - p.x, first.y - p.y) * scale < 24) return finishShape(shape)
        const x = Math.min(image.base.width, Math.max(0, p.x)), y = Math.min(image.base.height, Math.max(0, p.y))
        setShape((s) => [...s, { x, y }])
        return
      }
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
    [image, photo.id, picking, pickColor, shaping, shape, finishShape, selectingTool, cleanSelecting, ideasSelecting, ideasRepicking, ideasRepickAt, addSelectPoint, selectInclude, fixing, detection.pieces],
  )

  // Brush and eraser.
  const cleanBrushing = cleaning && (cleanupTool === 'brush' || cleanupTool === 'erase') && !cleanup.removing
  const brushing = (editing && (tool === 'brush' || tool === 'erase')) || cleanBrushing
  const { beginStroke: cleanBegin, extendStroke: cleanExtend, endStroke: cleanEnd } = cleanup
  const pointerTool = useMemo<PointerTool | undefined>(() => {
    if (cleanBrushing) {
      const radius = (info: { pointerType: string; pressure: number; scale: number }) => pressureRadius(brush / 2, info.pointerType, info.pressure) / info.scale
      return {
        accepts(type) {
          if (type === 'pen') {
            if (!pencilSeen) { pencilSeen = true; setPencilHint(true) }
            return true
          }
          return !(type === 'touch' && pencilSeen)
        },
        down: (p, info) => cleanBegin(p, radius(info), cleanupTool === 'erase'),
        move: (p, info) => cleanExtend(p, radius(info)),
        up: () => cleanEnd(),
        cancel: () => cleanEnd(),
      }
    }
    if (!brushing || !paint) return undefined
    const mode = tool === 'erase' ? 'erase' : 'add'
    const radius = (info: { pointerType: string; pressure: number; scale: number }) => pressureRadius(brush / 2, info.pointerType, info.pressure) / info.scale
    return {
      accepts(type) {
        if (type === 'pen') {
          if (!pencilSeen) { pencilSeen = true; setPencilHint(true) }
          return true
        }
        return !(type === 'touch' && pencilSeen)
      },
      down: (p, info) => paint.beginStroke(p, radius(info), mode),
      move: (p, info) => paint.extendStroke(p, radius(info)),
      up: () => paint.endStroke(),
      cancel: () => paint.cancelStroke(),
    }
  }, [brushing, cleanBrushing, cleanupTool, cleanBegin, cleanExtend, cleanEnd, paint, tool, brush])
  useEffect(() => {
    if (!pencilHint) return
    const t = setTimeout(() => setPencilHint(false), 4000)
    return () => clearTimeout(t)
  }, [pencilHint])

  // Drawing-app gestures while using Apple Pencil: double-tap with a finger switches brush and eraser,
  // a two-finger tap undoes and a three-finger tap redoes. A short note confirms what happened.
  const [gestureHint, setGestureHint] = useState<string | null>(null)
  useEffect(() => {
    if (!gestureHint) return
    const t = setTimeout(() => setGestureHint(null), 1200)
    return () => clearTimeout(t)
  }, [gestureHint])
  const toggleEraser = useCallback(() => {
    if (cleanBrushing) {
      const next = cleanupTool === 'erase' ? 'brush' : 'erase'
      setCleanupTool(next)
      setGestureHint(next === 'erase' ? 'Eraser' : 'Brush')
    } else {
      const next = tool === 'erase' ? 'brush' : 'erase'
      setTool(next)
      setGestureHint(next === 'erase' ? 'Eraser' : 'Brush')
    }
  }, [cleanBrushing, cleanupTool, tool])
  const { undoMark, redoMark, canUndoMark, canRedoMark } = cleanup
  const multiTap = useCallback((fingers: number) => {
    if (cleaning) {
      if (fingers === 2) { if (canUndoMark) { undoMark(); setGestureHint('Undo') } }
      else if (canRedoMark) { redoMark(); setGestureHint('Redo') }
      return
    }
    if (!paint) return
    if (fingers === 2) { if (paint.canUndo) { paint.undo(); setGestureHint('Undo') } }
    else if (paint.canRedo) { paint.redo(); setGestureHint('Redo') }
  }, [paint, cleaning, undoMark, redoMark, canUndoMark, canRedoMark])

  const [rotation, setRotation] = useState(0)

  const onHover = useCallback((p: Point | null, scale: number) => {
    hover.current = p ? { p, scale } : null
    viewer.current?.redraw()
  }, [])

  const drawOverlay = useCallback(
    (ctx: CanvasRenderingContext2D, _v: unknown, toScreen: (p: Point) => Point) => {
      if (panel === 'colors' && colorTab === 'match' && pickPoint && !wbOpen) {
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
      if (shaping && shape.length) {
        const pts = shape.map(toScreen)
        ctx.lineJoin = 'round'
        for (const [w, c] of [[4, 'rgba(0,0,0,0.5)'], [2, '#fff']] as const) {
          ctx.lineWidth = w
          ctx.strokeStyle = c
          ctx.beginPath()
          pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
          ctx.stroke()
        }
        pts.forEach((p, i) => {
          const r = i === dragCorner ? 9 : i === 0 && pts.length >= 3 ? 10 : 5
          ctx.fillStyle = i === 0 && pts.length >= 3 ? 'rgba(255,255,255,0.35)' : '#fff'
          ctx.strokeStyle = 'rgba(0,0,0,0.6)'
          ctx.lineWidth = 1.5
          ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
        })
      }
      if (selectingTool || cleanSelecting || ideasSelecting) {
        for (const pt of select.points) {
          const sp = toScreen(pt)
          ctx.lineWidth = 2
          ctx.fillStyle = pt.positive ? '#2f6f9f' : '#a3372f'
          ctx.strokeStyle = '#fff'
          ctx.beginPath(); ctx.arc(sp.x, sp.y, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
          ctx.beginPath()
          ctx.moveTo(sp.x - 4, sp.y); ctx.lineTo(sp.x + 4, sp.y)
          if (pt.positive) { ctx.moveTo(sp.x, sp.y - 4); ctx.lineTo(sp.x, sp.y + 4) }
          ctx.stroke()
        }
      }
      const h = hover.current
      if (brushing && h) {
        const s = toScreen(h.p)
        const r = brush / 2
        ctx.lineWidth = 1.5
        ctx.strokeStyle = 'rgba(0,0,0,0.55)'
        ctx.beginPath(); ctx.arc(s.x, s.y, r + 1, 0, Math.PI * 2); ctx.stroke()
        ctx.strokeStyle = '#fff'
        ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, Math.PI * 2); ctx.stroke()
      }
      if (!wbOpen || !wb || wb.mode !== 'sample' || !wb.samplePoint) return
      const s = toScreen(wb.samplePoint)
      ctx.lineWidth = 2
      ctx.strokeStyle = 'rgba(0,0,0,0.6)'
      ctx.beginPath(); ctx.arc(s.x, s.y, 11, 0, Math.PI * 2); ctx.stroke()
      ctx.strokeStyle = '#fff'
      ctx.beginPath(); ctx.arc(s.x, s.y, 9, 0, Math.PI * 2); ctx.stroke()
    },
    [wbOpen, wb, panel, colorTab, pickPoint, matchHex, shaping, shape, dragCorner, brushing, brush, selectingTool, cleanSelecting, ideasSelecting, select.points],
  )

  // Keyboard shortcuts (desktop).
  const panelRef = useRef(panel)
  panelRef.current = panel
  const cleanupRef = useRef(cleanup)
  cleanupRef.current = cleanup
  const hasPaint = !!paint?.hasPaint
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (isTyping(e.target) || document.querySelector('dialog[open], .overlay-screen')) return
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      // Undo for removals is in the Clean up panel; don't undo painting unseen.
      if (panelRef.current === 'cleanup') {
        if (e.key === 'Escape' && select.points.length) { e.preventDefault(); clearSelection() }
        else if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) cleanupRef.current.redoMark(); else cleanupRef.current.undoMark() }
        return
      }
      if (mod && k === 'z' && paint) {
        e.preventDefault()
        if (e.shiftKey) paint.redo()
        else paint.undo()
        return
      }
      if (mod && k === 'y' && paint) { e.preventDefault(); paint.redo(); return }
      if (mod || e.altKey) return
      if (e.key === '\\' && hasPaint) { setHoldBefore(true); return }
      if (k === 'c' && hasPaint && !e.repeat) { setCompare((c) => !c); return }
      if (!editing) return
      if (k === 'v') setTool('move')
      else if (k === 's') setTool('select')
      else if (k === 'b') setTool('brush')
      else if (k === 'e') setTool('erase')
      else if (k === 'p') setTool('shape')
      else if (e.key === '[') setBrush((b) => Math.max(MIN_BRUSH, Math.round(b / 1.2)))
      else if (e.key === ']') setBrush((b) => Math.min(MAX_BRUSH, Math.round(b * 1.2)))
      else if (e.key === 'Enter' && shaping && shape.length >= 3) finishShape(shape)
      else if (e.key === 'Backspace' && shaping && shape.length) setShape((s) => s.slice(0, -1))
      else if (e.key === 'Escape' && shaping && shape.length) setShape([])
      else if (e.key === 'Escape' && selectingTool && select.points.length) clearSelection()
      else if (e.key === 'Backspace' && selectingTool && select.points.length) select.undoPoint()
      else return
      e.preventDefault()
    }
    const up = (e: KeyboardEvent) => { if (e.key === '\\') setHoldBefore(false) }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [paint, editing, hasPaint, shaping, shape, finishShape, selectingTool, select, clearSelection])
  useEffect(() => { if (!hasPaint) { setCompare(false); setHoldBefore(false) } }, [hasPaint])

  // Simulated lighting (off while correcting white balance, which needs the photo's own light).
  const lightGains = useMemo(() => (wbOpen ? null : lightingGains(LIGHTING_PRESETS[lightIndex])), [lightIndex, wbOpen])
  useEffect(() => { paint?.setLight(lightGains) }, [paint, lightGains])
  useEffect(() => { roomLight.set(photo.projectId, lightIndex) }, [photo.projectId, lightIndex])

  const wbApplied = wb && wb.mode !== 'none'
  const showBefore = holdBefore && hasPaint
  const after = paint?.after ?? null
  const before = (lightGains && paint?.before) || image?.display || null
  const source = image ? (holdOriginal ? image.originalDisplay : showBefore ? before : after ?? image.display) : null

  return (
    <main className="workspace">
      <div className="toolbar" role="toolbar" aria-label="Photo tools">
        <div className="toolgroup">
          <button type="button" className="icon-btn" aria-label="Zoom out" onClick={() => viewer.current?.zoomOut()}><IconMinus /></button>
          <button type="button" className="icon-btn" aria-label="Fit to screen" title="Show the whole photo, upright" onClick={() => viewer.current?.fit()}><IconFit /></button>
          <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => viewer.current?.zoomIn()}><IconPlus /></button>
          <button
            type="button"
            className={rotation ? 'icon-btn rotate-btn rotated' : 'icon-btn rotate-btn'}
            aria-label={rotation ? `Rotate a quarter turn (now ${rotation}°)` : 'Rotate a quarter turn'}
            title="Rotate. Fit to screen straightens it again."
            onClick={() => viewer.current?.rotate90()}
          >
            <IconRotate />
            {rotation !== 0 && <span className="rotation-angle">{rotation}°</span>}
          </button>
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
            <button type="button" className="btn" onClick={() => { setWbMessage(null); openPanel(null); setWbOpen(true) }}>
              <IconDrop /> White balance
            </button>
          )}
          <button type="button" className={panel === 'paint' ? 'btn btn-primary' : 'btn'} aria-pressed={panel === 'paint'}
            onClick={() => openPanel(panel === 'paint' ? null : 'paint')}>
            <IconRoller /> Paint
          </button>
          <button type="button" className={panel === 'cleanup' ? 'btn btn-primary' : 'btn'} aria-pressed={panel === 'cleanup'}
            onClick={() => openPanel(panel === 'cleanup' ? null : 'cleanup')}>
            <IconBroom /> Clean up
          </button>
          <button type="button" className={panel === 'ideas' ? 'btn btn-primary' : 'btn'} aria-pressed={panel === 'ideas'}
            onClick={() => openPanel(panel === 'ideas' ? null : 'ideas')}>
            <IconPalette /> Ideas
          </button>
          <button type="button" className={panel === 'schemes' ? 'btn btn-primary' : 'btn'} aria-pressed={panel === 'schemes'}
            onClick={() => openPanel(panel === 'schemes' ? null : 'schemes')}>
            <IconBookmark /> Schemes
          </button>
          <button type="button" className={panel === 'colors' && !assigning ? 'btn btn-primary' : 'btn'} aria-pressed={panel === 'colors' && !assigning}
            onClick={() => openPanel(panel === 'colors' && !assigning ? null : 'colors')}>
            <IconSwatches /> Colors
          </button>
          <button type="button" className="icon-btn" aria-label="Delete photo" onClick={() => setConfirmDelete(true)}><IconTrash /></button>
        </div>
      </div>

      <div className="work-area">
      <div className="stage">
      <div className="stage-view">
        <Viewer
          ref={viewer}
          source={source}
          imageSize={image ? { width: image.base.width, height: image.base.height } : null}
          version={(image?.version ?? 0) * 1000 + (after ? 1 : 0)}
          onTap={sampling || shaping || selectingTool || cleanSelecting || fixing || ideasSelecting || ideasRepicking ? onTap : undefined}
          pointerTool={pointerTool}
          handles={shapeHandles}
          onDoubleTap={brushing ? toggleEraser : undefined}
          onMultiTap={editing || cleaning ? multiTap : undefined}
          onHover={brushing ? onHover : undefined}
          beforeSource={before}
          split={compare && !showBefore && hasPaint ? split : null}
          drawImageSpace={
            cleaning ? (holdOriginal || !cleanup.overlay ? undefined : (ctx) => { if (cleanup.overlay) ctx.drawImage(cleanup.overlay, 0, 0) })
            : panel === 'detect' && suggestOverlay && !showBefore ? (ctx) => ctx.drawImage(suggestOverlay, 0, 0)
            : ideasSelecting && selectOverlay && !showBefore ? (ctx) => ctx.drawImage(selectOverlay, 0, 0)
            : (editing || assigning) && !showBefore ? (ctx) => {
              paint?.drawActive(ctx)
              if (selectingTool && selectOverlay) ctx.drawImage(selectOverlay, 0, 0)
            }
            : undefined
          }
          drawOverlay={drawOverlay}
          onRotationChange={setRotation}
          cursor={sampling || shaping || selectingTool || cleanSelecting || ideasSelecting || ideasRepicking ? 'crosshair' : fixing ? 'pointer' : brushing ? 'none' : undefined}
          label={`Photo: ${photo.name}`}
        />
        {compare && hasPaint && !showBefore && <SplitDivider split={split} onSplit={setSplit} />}
        {showBefore && <div className="stage-hint" role="status">Before</div>}
        {holdOriginal && <div className="stage-hint stage-hint-low" role="status">Original photo</div>}
        {!image && !error && <div className="stage-status" role="status">Loading photo…</div>}
        {error && <div className="stage-status error" role="alert">{error}</div>}
        {paint?.error && <div className="stage-status error" role="alert">{paint.error}</div>}
        {picking && <div className="stage-hint" role="status">Tap the photo to pick a color</div>}
        {pencilHint && !gestureHint && <div className="stage-hint" role="status">Apple Pencil paints; fingers move the photo</div>}
        {gestureHint && <div className="stage-hint" role="status">{gestureHint}</div>}
        {ideasRepicking && <div className="stage-hint" role="status">Tap the photo to pick the color again</div>}
        {surpriseHint && !gestureHint && <div className="stage-hint surprise-hint" role="status">{surpriseHint}</div>}
        {(detection.running || detection.error) && !wbOpen && (
          <DetectStatus running={detection.running} error={detection.error} onRetry={detection.run} />
        )}
      </div>
      {/* Tool bars sit below the photo, never over it, so every part of the photo can be edited. */}
      {((image && !wbOpen && !cleaning) || cleaning || (editing && activeSurface)) && (
        <div className="photo-bar">
          {cleaning && (
            <CleanupDock
              tool={cleanupTool}
              onTool={switchCleanupTool}
              size={brush}
              onSize={setBrush}
              include={selectInclude}
              onInclude={setSelectInclude}
              points={select.points.length}
              selectStatus={cleanSelecting ? selectStatusText : null}
              hasMarks={cleanup.hasMarks}
              removing={cleanup.removing}
              canUndo={cleanup.canUndoMark}
              canRedo={cleanup.canRedoMark}
              onUndo={cleanup.undoMark}
              onRedo={cleanup.redoMark}
              onKeep={() => { cleanup.keepSelection(); clearSelection(); setSelectInclude(true) }}
              onClear={() => { cleanup.clearMarks(); clearSelection(); setSelectInclude(true) }}
              onRemove={() => void cleanup.remove()}
            />
          )}
          {editing && activeSurface && (
            <ToolDock
              surfaceName={activeSurface.name}
              tool={tool}
              onTool={setTool}
              size={brush}
              onSize={setBrush}
              shapeMode={shapeMode}
              onShapeMode={setShapeMode}
              shapePoints={shape.length}
              onFinishShape={() => finishShape(shape)}
              onCancelShape={() => setShape([])}
              canUndo={paint.canUndo}
              canRedo={paint.canRedo}
              onUndo={() => paint.undo()}
              onRedo={() => paint.redo()}
              showArea={paint.showArea}
              onShowArea={(on) => paint.setShowArea(on)}
              onDone={() => setActiveId(null)}
              select={{
                include: selectInclude,
                onInclude: setSelectInclude,
                points: select.points.length,
                hasMask: !!select.mask,
                status: selectStatusText,
                onClear: clearSelection,
                onAdd: () => { if (select.mask) { paint.applyMask(select.mask, 'add'); clearSelection(); setSelectInclude(true) } },
                onCut: () => { if (select.mask) { paint.applyMask(select.mask, 'erase'); clearSelection(); setSelectInclude(true) } },
              }}
            />
          )}
          {image && !wbOpen && !cleaning && (
            <div className="stage-controls">
              {harmony.surpriseStep.count > 1 && (
                <button type="button" className="stage-btn surprise-back" disabled={harmony.surpriseStep.index <= 0}
                  aria-label="Back to the previous surprise" title="Previous surprise" onClick={() => stepSurprise(-1)}>
                  <IconBack width={18} height={18} /> Back
                </button>
              )}
              <button type="button" className="stage-btn surprise-stage-btn" disabled={!catalog} onClick={surpriseMe}
                title="Try a new palette chosen to suit your room">
                <IconDice width={18} height={18} /> Surprise me
              </button>
              {harmony.surprise && harmony.appliedId === harmony.surprise.id && (
                <button type="button" className="stage-btn" disabled={roomSaved} onClick={() => harmony.surprise && savePalette(harmony.surprise)}
                  title="Keep this palette in Schemes">
                  <IconBookmark width={18} height={18} /> {roomSaved ? 'Saved' : 'Save'}
                </button>
              )}
              <LightingControl index={lightIndex} onIndex={setLightIndex} />
              {hasPaint && <CompareButtons compare={compare} onCompare={setCompare} onHold={setHoldBefore} />}
            </div>
          )}
        </div>
      )}
      </div>

      {panel === 'colors' && (
        <ColorPanel
          tab={colorTab}
          onTab={(t) => { setColorTab(t); if (t !== 'match') setPicking(false) }}
          matchHex={matchHex}
          onMatchHex={setMatchHex}
          picking={picking}
          canPick={!!image}
          onPick={() => setPicking((p) => !p)}
          onClose={() => openPanel(null)}
          fitOf={harmony.elements.length ? harmony.fitOf : undefined}
          assign={assigning ? {
            surfaceName: assigning.name,
            currentCode: assigning.colorCode,
            onAssign: (c) => {
              void repo.updateSurface(assigning.id, { colorCode: c.code })
              setAssigning(null)
              setPicking(false)
              setPanel('paint')
            },
            onCancel: () => { setAssigning(null); setPicking(false); setPanel('paint') },
            onPreview: previewColor,
          } : undefined}
        />
      )}
      {panel === 'paint' && (
        <SurfacesPanel
          surfaces={surfaces}
          catalog={catalog}
          activeId={activeId}
          hasArea={(id) => !!paint?.hasArea(id)}
          onActivate={(id) => {
            setActiveId(id)
            if (id && paint && !paint.hasArea(id) && tool === 'move') setTool('brush')
          }}
          onChooseColor={(s) => { setAssigning(s); setPicking(false); setPanel('colors') }}
          onUpdate={(id, patch) => void repo.updateSurface(id, patch)}
          onClearArea={(id) => paint?.clearArea(id)}
          onDelete={(id) => { if (id === activeId) setActiveId(null); void repo.deleteSurface(id) }}
          onAdd={async (name) => setActiveId((await repo.addSurface(photo.projectId, name)).id)}
          onClose={() => openPanel(null)}
          detect={{
            label: detection.record ? 'Review detected surfaces' : 'Detect surfaces automatically',
            running: detection.running,
            onClick: () => (detection.record ? setPanel('detect') : detection.run()),
          }}
        />
      )}
      {panel === 'ideas' && (
        <HarmonyPanel
          ready={!!catalog}
          elements={harmony.elements}
          palettes={harmony.palettes}
          surprise={harmony.surprise}
          appliedId={harmony.appliedId}
          canUndo={harmony.canUndo}
          onUndo={harmony.undo}
          onApply={harmony.apply}
          save={{ saved: roomSaved, onSave: savePalette }}
          onSurprise={surpriseMe}
          surpriseStep={harmony.surpriseStep}
          onSurpriseStep={stepSurprise}
          mood={harmony.mood}
          onMood={harmony.setMood}
          floorHex={harmony.floorHex}
          adding={ideasAdding}
          onStartAdd={() => { harmony.setRepicking(null); setIdeasAdding({ label: 'Sofa' }) }}
          onAddLabel={(label) => setIdeasAdding({ label })}
          onConfirmAdd={async () => {
            if (!select.mask || !ideasAdding) return
            if (await harmony.addFromMask(select.mask, ideasAdding.label)) setIdeasAdding(null)
          }}
          onCancelAdd={() => setIdeasAdding(null)}
          select={{ include: selectInclude, onInclude: setSelectInclude, points: select.points.length, hasMask: !!select.mask, status: ideasSelecting ? selectStatusText : null, onClear: () => { clearSelection(); setSelectInclude(true) } }}
          onAddCloseUp={harmony.addCloseUp}
          onRemoveElement={harmony.removeElement}
          onRemoveSwatch={harmony.removeSwatch}
          repicking={harmony.repicking}
          onRepick={(id, index) => { setIdeasAdding(null); harmony.setRepicking({ id, index }) }}
          onCancelRepick={() => harmony.setRepicking(null)}
          detect={{ show: !detection.record, running: detection.running, onClick: detection.run }}
          onClose={() => openPanel(null)}
        />
      )}
      {panel === 'schemes' && (
        <SchemesPanel
          schemes={schemes}
          surfaces={surfaces}
          catalog={catalog}
          onSave={(name) => void repo.saveScheme(photo.projectId, name)}
          onApply={(id) => void repo.applyScheme(id)}
          onUpdate={(id) => void repo.updateSchemeFromRoom(id)}
          onRename={(id, name) => void repo.renameScheme(id, name)}
          onDuplicate={(id) => void repo.duplicateScheme(id)}
          onDelete={(id) => void repo.deleteScheme(id)}
          onEditEntry={(id, surfaceId, patch, onRoom) => void repo.editSchemeEntry(id, surfaceId, patch, onRoom)}
          onCompare={() => setOverlay('compare')}
          onFinalView={() => setOverlay('final')}
          onShoppingList={() => setOverlay('shopping')}
          onClose={() => openPanel(null)}
        />
      )}
      {panel === 'cleanup' && (
        <CleanupPanel
          patches={cleanupRow?.c?.patches ?? []}
          model={cleanup.model}
          onModel={cleanup.setModel}
          removing={cleanup.removing}
          error={cleanup.error}
          lastMs={cleanup.lastMs}
          onUndo={cleanup.undo}
          onRestore={cleanup.restore}
          onHoldOriginal={(on) => setHoldOriginal(on && !!image?.removals)}
          onClose={() => openPanel(null)}
        />
      )}
      {panel === 'detect' && detection.record && (
        <SuggestionsPanel
          masks={(detected ?? []).slice().sort((a, b) => REGION_KINDS.indexOf(a.kind) - REGION_KINDS.indexOf(b.kind))}
          trim={detection.record.trim}
          surfaces={surfaces}
          assignment={assignment}
          onAssign={(kind, target) => setAssignment((a) => ({ ...a, [kind]: target }))}
          focus={focusRegion}
          onFocus={setFocusRegion}
          onApply={() => void applySuggestions()}
          onDismiss={() => { void repo.setDetectionStatus(photo.id, 'dismissed'); setFocusRegion(null); openPanel(null) }}
          onRedetect={detection.run}
          running={detection.running}
          canFix={!!detection.pieces}
          tapped={tappedPiece ? { kind: tappedKind } : null}
          onFix={(kind) => {
            if (!tappedPiece) return
            detection.relabel(tappedPiece, kind)
          }}
          onUntap={() => setTappedPiece(null)}
          onClose={() => { setFocusRegion(null); openPanel(null) }}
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

      {overlay && catalog && createPortal(
        overlay === 'compare' ? (
          <CompareView photos={roomPhotos.length ? roomPhotos : [photo]} startPhotoId={photo.id} surfaces={surfaces} schemes={schemes}
            catalog={catalog} roomName={roomName} onClose={() => setOverlay(null)} />
        ) : overlay === 'final' ? (
          <FinalView photos={roomPhotos.length ? roomPhotos : [photo]} startPhotoId={photo.id} surfaces={surfaces} schemes={schemes}
            catalog={catalog} roomName={roomName} onClose={() => setOverlay(null)} />
        ) : (
          <ShoppingList projectId={photo.projectId} surfaces={surfaces} schemes={schemes} catalog={catalog} roomName={roomName}
            onClose={() => setOverlay(null)} />
        ),
        document.body,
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
