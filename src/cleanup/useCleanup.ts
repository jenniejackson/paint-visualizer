/**
 * Clutter removal for one open photo: what's marked for removal (brush
 * strokes plus the current tap-to-select outline), the overlay showing it,
 * and the Remove / Undo / Restore actions.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createMask, diffRect, readRect, stampDisc, stampSegment, writeRect, type Mask, type Rect, type StrokePoint } from '../mask'
import type { PhotoImage } from '../photo/usePhotoImage'
import { repo } from '../projects/repo'
import { removeClutter } from './client'
import { applyPatch, cropRgba, type Rgba } from './inpaint'
import { drawHatch } from './hatch'
import type { CleanupModelId } from './protocol'

const MODEL_KEY = 'pv-cleanup-model'
/**
 * Set while a removal runs. Still set when the page loads means the page went away
 * mid-removal: on iPad that's Safari reloading it because memory ran out.
 */
const RUNNING_KEY = 'pv-cleanup-running'
/** Shown once in the panel after such a reload. */
let reloadNotice: string | null = null
try {
  const was = localStorage.getItem(RUNNING_KEY)
  if (was) {
    localStorage.removeItem(RUNNING_KEY)
    if (was === 'lama') {
      localStorage.setItem(MODEL_KEY, 'migan')
      reloadNotice = 'The page reloaded during the last removal, most likely because this device ran out of memory for the Best quality model. Clean up now uses Quick, which needs much less. You can switch back under Model.'
    } else {
      reloadNotice = 'The page reloaded during the last removal, most likely because this device ran out of memory. Closing other tabs and apps can help.'
    }
  }
} catch { /* no storage */ }

export function savedCleanupModel(): CleanupModelId {
  try { return localStorage.getItem(MODEL_KEY) === 'migan' ? 'migan' : 'lama' } catch { return 'lama' }
}

export interface CleanupState {
  /** Overlay canvas (photo-sized) with the marked area hatched, or null if nothing is marked. */
  overlay: HTMLCanvasElement | null
  hasMarks: boolean
  removing: boolean
  error: string | null
  /** Why the model changed after the page reloaded mid-removal, or null. */
  notice: string | null
  dismissNotice: () => void
  /** How long the last removal took, e.g. for "Removed in 6 s". */
  lastMs: number | null
  model: CleanupModelId
  setModel: (m: CleanupModelId) => void
  beginStroke: (p: { x: number; y: number }, r: number, erase: boolean) => void
  extendStroke: (p: { x: number; y: number }, r: number) => void
  endStroke: () => void
  clearMarks: () => void
  /**
   * Keep the current tap-to-select outline marked, so you can tap something else or
   * trim it with the eraser. Returns false if there was no outline.
   */
  keepSelection: () => boolean
  /** Undo / redo marking (brush strokes, kept outlines, Clear). */
  canUndoMark: boolean
  canRedoMark: boolean
  undoMark: () => void
  redoMark: () => void
  remove: () => Promise<void>
  undo: () => void
  restore: () => void
  /** Bumps whenever the overlay changes (for redrawing the viewer). */
  version: number
}

export function useCleanup(photoId: string, image: PhotoImage | null, selection: Uint8Array | null, onRemoved: () => void): CleanupState {
  const w = image?.base.width ?? 0, h = image?.base.height ?? 0
  const marks = useRef<Mask | null>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const stroke = useRef<{ last: StrokePoint; erase: boolean; before: Uint8Array } | null>(null)
  // Marking history: the changed rectangle before and after each change.
  const undoStack = useRef<{ rect: Rect; before: Uint8Array; after: Uint8Array }[]>([])
  const redoStack = useRef<typeof undoStack.current>([])
  const [historyVersion, setHistoryVersion] = useState(0)
  const [hasStrokes, setHasStrokes] = useState(false)
  const [version, setVersion] = useState(0)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastMs, setLastMs] = useState<number | null>(null)
  const [model, setModelState] = useState<CleanupModelId>(savedCleanupModel)
  const [notice, setNotice] = useState(reloadNotice)
  const dismissNotice = useCallback(() => { reloadNotice = null; setNotice(null) }, [])
  const setModel = useCallback((m: CleanupModelId) => {
    setModelState(m)
    try { localStorage.setItem(MODEL_KEY, m) } catch { /* ignore */ }
  }, [])

  useEffect(() => {
    marks.current = w && h ? createMask(w, h) : null
    undoStack.current = []
    redoStack.current = []
    setHistoryVersion((v) => v + 1)
    setHasStrokes(false)
  }, [photoId, w, h])

  const combined = useCallback((): Uint8Array | null => {
    const m = marks.current
    if (!m) return null
    if (!selection || selection.length !== m.data.length) return m.data
    const out = m.data.slice()
    for (let i = 0; i < out.length; i++) if (selection[i] > out[i]) out[i] = selection[i]
    return out
  }, [selection])

  const redraw = useCallback((rect?: { x0: number; y0: number; x1: number; y1: number }) => {
    const data = combined()
    if (!data || !w) return
    canvas.current ??= document.createElement('canvas')
    drawHatch(canvas.current, data, w, h, rect)
    setVersion((v) => v + 1)
  }, [combined, w, h])

  /** Remember a change to the marks (`before` = the whole mask before it), for Undo. */
  const record = useCallback((before: Uint8Array) => {
    const m = marks.current
    if (!m) return
    const rect = diffRect(before, m.data, m.width, m.height)
    if (!rect) return
    undoStack.current.push({ rect, before: readRect({ ...m, data: before }, rect), after: readRect(m, rect) })
    if (undoStack.current.length > 40) undoStack.current.shift()
    redoStack.current = []
    setHistoryVersion((v) => v + 1)
  }, [])

  const step = useCallback((from: typeof undoStack, to: typeof undoStack, key: 'before' | 'after') => {
    const m = marks.current, e = from.current.pop()
    if (!m || !e) return
    writeRect(m, e.rect, e[key])
    to.current.push(e)
    setHasStrokes(m.data.some((v) => v > 0))
    setHistoryVersion((v) => v + 1)
    redraw(e.rect)
  }, [redraw])
  const undoMark = useCallback(() => step(undoStack, redoStack, 'before'), [step])
  const redoMark = useCallback(() => step(redoStack, undoStack, 'after'), [step])

  // Whole overlay when the selection or photo changes.
  useEffect(() => { redraw() }, [redraw])

  const beginStroke = useCallback((p: { x: number; y: number }, r: number, erase: boolean) => {
    const m = marks.current
    if (!m) return
    const pt = { x: p.x, y: p.y, r }
    stroke.current = { last: pt, erase, before: m.data.slice() }
    const rect = stampDisc(m, pt.x, pt.y, r, erase ? 'erase' : 'add')
    if (!erase) setHasStrokes(true)
    redraw(rect)
  }, [redraw])
  const extendStroke = useCallback((p: { x: number; y: number }, r: number) => {
    const m = marks.current, s = stroke.current
    if (!m || !s) return
    const pt = { x: p.x, y: p.y, r }
    const rect = stampSegment(m, s.last, pt, s.erase ? 'erase' : 'add')
    s.last = pt
    redraw(rect)
  }, [redraw])
  const endStroke = useCallback(() => {
    const s = stroke.current
    stroke.current = null
    const m = marks.current
    if (!m) return
    if (s) record(s.before)
    setHasStrokes(m.data.some((v) => v > 0))
  }, [record])

  const clearMarks = useCallback(() => {
    const m = marks.current
    if (m) {
      const before = m.data.slice()
      m.data.fill(0)
      record(before)
    }
    setHasStrokes(false)
    redraw()
  }, [redraw, record])

  const keepSelection = useCallback(() => {
    const m = marks.current
    if (!m || !selection || selection.length !== m.data.length) return false
    const before = m.data.slice()
    for (let i = 0; i < selection.length; i++) if (selection[i] > m.data[i]) m.data[i] = selection[i]
    record(before)
    setHasStrokes(m.data.some((v) => v > 0))
    return true
  }, [selection, record])

  const hasMarks = hasStrokes || !!selection?.some((v) => v > 0)

  const remove = useCallback(async () => {
    const mask = combined()
    if (!image || !mask || removing) return
    setRemoving(true)
    setError(null)
    try { localStorage.setItem(RUNNING_KEY, model) } catch { /* ignore */ }
    try {
      const r = await removeClutter(model, image.base, mask)
      if (!r.patch) return
      const patch = { x: r.patch.x, y: r.patch.y, image: { width: r.patch.width, height: r.patch.height, data: r.patch.data } }
      const png = await encode(patch.image, 'image/png')
      // Thumbnails of the spot (with some room around it), before and after.
      const pad = Math.round(Math.max(patch.image.width, patch.image.height) * 0.25)
      const rect = {
        x0: Math.max(0, patch.x - pad), y0: Math.max(0, patch.y - pad),
        x1: Math.min(image.base.width, patch.x + patch.image.width + pad), y1: Math.min(image.base.height, patch.y + patch.image.height + pad),
      }
      const before = cropRgba(image.base, rect)
      const after = cropRgba(image.base, rect)
      applyPatch(after, { x: patch.x - rect.x0, y: patch.y - rect.y0, image: patch.image })
      await repo.addCleanupPatch(photoId, image.base.width, image.base.height, {
        x: patch.x, y: patch.y, width: patch.image.width, height: patch.image.height, png,
        before: await encode(before, 'image/jpeg', 200), after: await encode(after, 'image/jpeg', 200), model,
      })
      setLastMs(r.ms)
      clearMarks()
      undoStack.current = []
      redoStack.current = []
      setHistoryVersion((v) => v + 1)
      onRemoved()
    } catch (err) {
      console.error(err)
      const msg = err instanceof Error ? err.message : ''
      if (msg === 'cancelled') return // the panel was closed meanwhile
      setError(typeof navigator !== 'undefined' && navigator.onLine === false || /fetch|network|download/i.test(msg)
        ? 'Clean up needs to download its model once. Check the internet connection, then try again.'
        : /memory|stopped/i.test(msg) && model === 'lama'
          ? 'This device ran out of memory for the Best quality model. Try Quick (under Model, below).'
          : "That couldn't be removed on this device. Try a smaller area, or the Quick model.")
    } finally {
      try { localStorage.removeItem(RUNNING_KEY) } catch { /* ignore */ }
      setRemoving(false)
    }
  }, [combined, image, removing, model, photoId, clearMarks, onRemoved])

  const undo = useCallback(() => { void repo.undoCleanupPatch(photoId) }, [photoId])
  const restore = useCallback(() => { void repo.clearCleanup(photoId) }, [photoId])

  const overlay = useMemo(() => (hasMarks ? canvas.current : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the canvas is redrawn in place; `version` tracks it
    [hasMarks, version])

  return { overlay, hasMarks, removing, error, lastMs, model, setModel, beginStroke, extendStroke, endStroke, clearMarks, keepSelection, remove, undo, restore, version, notice, dismissNotice,
    canUndoMark: historyVersion >= 0 && undoStack.current.length > 0,
    canRedoMark: historyVersion >= 0 && redoStack.current.length > 0,
    undoMark, redoMark,
  }
}

/** Encode RGBA pixels as PNG (keeps alpha) or a small JPEG (thumbnails, longest side `maxSide`). */
async function encode(img: Rgba, type: 'image/png' | 'image/jpeg', maxSide?: number): Promise<Uint8Array> {
  const c = document.createElement('canvas')
  c.width = img.width
  c.height = img.height
  c.getContext('2d')!.putImageData(new ImageData(img.data.slice() as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0)
  let out = c
  if (maxSide && Math.max(img.width, img.height) > maxSide) {
    const s = maxSide / Math.max(img.width, img.height)
    out = document.createElement('canvas')
    out.width = Math.max(1, Math.round(img.width * s))
    out.height = Math.max(1, Math.round(img.height * s))
    const ctx = out.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(c, 0, 0, out.width, out.height)
  }
  const blob = await new Promise<Blob | null>((res) => out.toBlob(res, type, 0.85))
  if (!blob) throw new Error('Could not save the result.')
  return new Uint8Array(await blob.arrayBuffer())
}
