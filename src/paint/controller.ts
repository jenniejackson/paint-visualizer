/**
 * Paint state for one photo: each surface's mask, mask editing (brush,
 * eraser, polygon, clear) with undo/redo, saving, and the rendered result.
 *
 * Rendering is split so brushing feels live:
 * - `after`: the photo with every painted surface, made in the worker.
 *   While a surface is being edited it holds only the surfaces *below* it.
 * - The surface being edited is drawn over that from `live` = its full-photo
 *   paint layer (from the worker) cut out by its mask, updated on the main
 *   thread for just the brushed rectangle on every pointer move.
 * - Surfaces above it (e.g. Doors while editing Walls) come last, from
 *   `above`, a transparent layer, so overlaps look the same as when not editing.
 *
 * Plain class (not React) so pointer moves don't cause React renders; React
 * subscribes via `subscribe` for button states.
 */
import {
  clipRect, createMask, emptyRect, fillSoftPolygon, snapCorner, type Snap, isEmptyRect, isMaskEmpty, maskBounds, MaskHistory, readRect,
  stampDisc, stampSegment, unionRect, writeRect, type BrushMode, type Mask, type Pt, type Rect, type StrokePoint,
} from '../mask'
import type { Sheen } from '../color/recolor'
import type { Gains } from '../color/whiteBalance'
import { PaintClient } from '../render/paintClient'
import type { PaintLayerSpec } from '../render/renderer'
import { repo } from '../projects/repo'

/**
 * Slight feather for Shape edges, in mask pixels: about 1 px per 1000 px of the
 * photo's long side (2 on a typical 2048 px photo), so edges are soft but crisp.
 */
export function shapeSoftness(width: number, height: number): number {
  return Math.max(1, Math.round(Math.max(width, height) / 1000))
}

export interface SurfacePaint {
  id: string
  /** Paint colour, or undefined if none chosen yet. */
  hex?: string
  sheen: Sheen
  hidden: boolean
}

/** Tint used to show a surface's area while editing it. */
export const AREA_TINT: [number, number, number] = [236, 64, 122]
const AREA_ALPHA = 0.45
const SAVE_DELAY = 700

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}
const ctx2d = (c: HTMLCanvasElement) => c.getContext('2d')!

export class PaintController {
  readonly width: number
  readonly height: number
  private photoId: string
  private client = new PaintClient()
  private masks = new Map<string, Mask>()
  private versions = new Map<string, number>()
  /** Cached "has any painted pixels" per surface (scanning a mask takes a few ms). */
  private areaCache = new Map<string, boolean>()
  private history = new MaskHistory<string>()
  private surfaces: SurfacePaint[] = []
  private activeId: string | null = null
  private listeners = new Set<() => void>()
  private saveTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private disposed = false
  private loaded = false

  /** Rendered photo (see class comment). Null until the first render. */
  after: HTMLCanvasElement | null = null
  /** Goes up each time `after` is redrawn. */
  afterVersion = 0
  private afterKey = ''
  private aboveCanvas: HTMLCanvasElement | null = null
  private aboveKey = ''
  /** Simulated lighting (gains applied to the finished picture), or null for the photo's own light. */
  private light: Gains | null = null
  /** The unpainted photo under the simulated light (null when there is none), for before/after. */
  before: HTMLCanvasElement | null = null
  private beforeKey = ''
  private layerCanvas: HTMLCanvasElement | null = null
  private layerKey = ''
  private layerReady = false
  private maskCanvas: HTMLCanvasElement | null = null
  private liveCanvas: HTMLCanvasElement | null = null
  showArea = false
  rendering = false
  error: string | null = null

  // Stroke in progress.
  private stroke: { id: string; before: Uint8Array; rect: Rect; last: StrokePoint; mode: BrushMode } | null = null

  /** Called after anything visible changes (the viewer repaints). */
  private onRedraw: () => void = () => {}
  setRedraw(fn: () => void): void {
    this.onRedraw = fn
  }

  constructor(photoId: string, width: number, height: number) {
    this.photoId = photoId
    this.width = width
    this.height = height
  }

  // ----- lifecycle -------------------------------------------------------

  /** Load the photo's pixels (with white balance applied) and its saved masks. */
  async load(pixels: Uint8ClampedArray): Promise<void> {
    await this.client.setBase(pixels, this.width, this.height)
    if (!this.loaded) {
      const saved = await repo.loadMasks(this.photoId)
      if (this.disposed) return
      for (const [id, m] of saved) {
        if (m.width !== this.width || m.height !== this.height) continue
        this.masks.set(id, m)
        await this.client.setMask(id, m.data)
      }
      this.areaCache.clear()
      this.loaded = true
    }
    this.afterKey = ''
    this.layerKey = ''
    this.aboveKey = ''
    this.beforeKey = ''
    if (this.activeId) this.rebuildMaskCanvas()
    this.requestRender()
    this.emit()
  }

  dispose(): void {
    this.disposed = true
    this.flushSaves()
    for (const c of [this.after, this.before, this.aboveCanvas, this.layerCanvas, this.maskCanvas, this.liveCanvas]) if (c) c.width = c.height = 0 // free memory now (Safari)
    this.after = this.before = this.aboveCanvas = this.layerCanvas = this.maskCanvas = this.liveCanvas = null
    this.listeners.clear()
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit() {
    for (const fn of this.listeners) fn()
    this.onRedraw()
  }

  // ----- state -------------------------------------------------------------

  get isLoaded() { return this.loaded }
  get canUndo() { return this.history.canUndo }
  get canRedo() { return this.history.canRedo }
  get active() { return this.activeId }

  hasArea(id: string): boolean {
    let v = this.areaCache.get(id)
    if (v === undefined) {
      const m = this.masks.get(id)
      v = !!m && !isMaskEmpty(m)
      this.areaCache.set(id, v)
    }
    return v
  }

  /**
   * Where a Shape corner at `p` should snap: onto the edge or corner of any
   * surface's area here, the photo's edge, or one of `points`. Null = leave it.
   */
  snap(p: Pt, radius: number, points: Pt[] = []): Snap | null {
    const masks = [...this.masks.entries()].filter(([id]) => this.hasArea(id)).map(([, m]) => m)
    return snapCorner(p, radius, masks, points, { width: this.width, height: this.height })
  }

  /** Whether any surface has an area marked in this photo (painted or not). */
  get anyArea(): boolean {
    for (const id of this.masks.keys()) if (this.hasArea(id)) return true
    return false
  }

  /** Whether anything is painted (for showing before/after controls). */
  get hasPaint(): boolean {
    return this.surfaces.some((s) => s.hex && !s.hidden && this.hasArea(s.id))
  }

  setSurfaces(list: SurfacePaint[]): void {
    this.surfaces = list
    for (const id of [...this.masks.keys()]) if (!list.some((s) => s.id === id)) this.forget(id)
    if (this.activeId && !list.some((s) => s.id === this.activeId)) this.activeId = null
    this.requestRender()
    this.emit()
  }

  setActive(id: string | null): void {
    if (id === this.activeId) return
    this.cancelStroke()
    this.activeId = id
    this.layerReady = false
    this.layerKey = ''
    if (id) this.rebuildMaskCanvas()
    this.requestRender()
    this.emit()
  }

  setShowArea(on: boolean): void {
    this.showArea = on
    this.emit()
  }

  private forget(id: string) {
    this.masks.delete(id)
    this.areaCache.delete(id)
    this.history.drop(id)
    const t = this.saveTimers.get(id)
    if (t) clearTimeout(t)
    this.saveTimers.delete(id)
    void this.client.dropMask(id)
  }

  private maskFor(id: string): Mask {
    let m = this.masks.get(id)
    if (!m) {
      m = createMask(this.width, this.height)
      this.masks.set(id, m)
    }
    return m
  }

  // ----- editing ---------------------------------------------------------

  beginStroke(p: Pt, radius: number, mode: BrushMode): void {
    const id = this.activeId
    if (!id) return
    this.cancelStroke()
    const mask = this.maskFor(id)
    const pt = { x: p.x, y: p.y, r: radius }
    this.stroke = { id, before: mask.data.slice(), rect: emptyRect(), last: pt, mode }
    this.touch(stampDisc(mask, pt.x, pt.y, pt.r, mode))
  }

  extendStroke(p: Pt, radius: number): void {
    const s = this.stroke
    if (!s) return
    const pt = { x: p.x, y: p.y, r: radius }
    if (Math.hypot(pt.x - s.last.x, pt.y - s.last.y) < Math.max(0.5, radius * 0.1)) return
    this.touch(stampSegment(this.maskFor(s.id), s.last, pt, s.mode))
    s.last = pt
  }

  endStroke(): void {
    const s = this.stroke
    if (!s) return
    this.stroke = null
    const rect = clipRect(s.rect, this.width, this.height)
    if (isEmptyRect(rect)) return
    this.history.record(s.id, this.maskFor(s.id), s.before, rect)
    this.committed(s.id)
  }

  cancelStroke(): void {
    const s = this.stroke
    if (!s) return
    this.stroke = null
    const rect = clipRect(s.rect, this.width, this.height)
    if (isEmptyRect(rect)) return
    const mask = this.maskFor(s.id)
    writeRect(mask, rect, readRect({ ...mask, data: s.before }, rect))
    this.refreshCanvases(rect)
    this.onRedraw()
  }

  /** Add or cut out a polygon on the active surface. */
  applyPolygon(points: Pt[], mode: BrushMode): void {
    const id = this.activeId
    if (!id || points.length < 3) return
    const mask = this.maskFor(id)
    const before = mask.data.slice()
    const r = fillSoftPolygon(mask, points, mode, shapeSoftness(this.width, this.height))
    if (!r) return
    const rect = clipRect(r, this.width, this.height)
    this.refreshCanvases(rect)
    this.history.record(id, mask, before, rect)
    this.committed(id)
  }

  /** Remove a surface's area from this photo (undoable). */
  clearArea(id: string): void {
    const mask = this.masks.get(id)
    const bounds = mask && maskBounds(mask)
    if (!mask || !bounds) return
    const before = mask.data.slice()
    mask.data.fill(0)
    this.history.record(id, mask, before, bounds)
    if (id === this.activeId) this.refreshCanvases(bounds)
    this.committed(id)
  }

  /**
   * Add masks (full photo size, 0..255) to several surfaces' areas at once,
   * as one undo step: used for accepting detected surfaces. Where a later
   * entry overlaps an earlier one, the later one wins (e.g. trim cuts its
   * band out of the walls), so pass them in that order.
   */
  applyMasks(entries: { surfaceId: string; data: Uint8Array }[]): void {
    const step = []
    const n = this.width * this.height
    const touched = new Set<string>()
    const befores = new Map<string, Uint8Array>()
    const snapshot = (id: string) => {
      if (!befores.has(id)) befores.set(id, this.maskFor(id).data.slice())
    }
    for (const { surfaceId, data } of entries) {
      if (data.length !== n) continue
      snapshot(surfaceId)
      const m = this.maskFor(surfaceId).data
      for (let i = 0; i < n; i++) if (data[i] > m[i]) m[i] = data[i]
      touched.add(surfaceId)
      // Overlapping coverage from this entry is removed from surfaces filled earlier in this batch.
      for (const other of touched) {
        if (other === surfaceId) continue
        const o = this.maskFor(other).data
        for (let i = 0; i < n; i++) if (data[i] && o[i]) o[i] = Math.min(o[i], 255 - data[i])
      }
    }
    const full = { x0: 0, y0: 0, x1: this.width, y1: this.height }
    for (const id of touched) step.push(this.history.makeEdit(id, this.maskFor(id), befores.get(id)!, full))
    this.history.pushStep(step)
    for (const id of touched) this.afterEdit(id, full)
  }

  /** Add (or cut) one mask on the active surface, e.g. a tap-to-select result. */
  applyMask(data: Uint8Array, mode: BrushMode): void {
    const id = this.activeId
    if (!id || data.length !== this.width * this.height) return
    const mask = this.maskFor(id)
    const before = mask.data.slice()
    const m = mask.data
    if (mode === 'add') { for (let i = 0; i < m.length; i++) if (data[i] > m[i]) m[i] = data[i] }
    else for (let i = 0; i < m.length; i++) if (data[i]) m[i] = Math.min(m[i], 255 - data[i])
    const rect = maskBounds({ width: this.width, height: this.height, data })
    if (!rect) return
    this.history.record(id, mask, before, rect)
    this.afterEdit(id, rect)
  }

  undo(): void {
    this.cancelStroke()
    const s = this.history.undoStep((k) => this.masks.get(k))
    if (s) for (const e of s) this.afterEdit(e.key, e.rect)
  }

  redo(): void {
    this.cancelStroke()
    const s = this.history.redoStep((k) => this.masks.get(k))
    if (s) for (const e of s) this.afterEdit(e.key, e.rect)
  }

  private afterEdit(id: string, rect: Rect) {
    if (id === this.activeId) this.refreshCanvases(rect)
    this.committed(id)
  }

  /** A brush stamp changed `r` of the active mask: update the live preview there. */
  private touch(r: Rect) {
    if (!this.stroke) return
    this.stroke.rect = unionRect(this.stroke.rect, r)
    this.refreshCanvases(clipRect(r, this.width, this.height))
    this.onRedraw()
  }

  /** An edit is finished: re-render, save soon. */
  private committed(id: string) {
    this.editVersion++
    this.areaCache.delete(id)
    this.versions.set(id, (this.versions.get(id) ?? 0) + 1)
    void this.client.setMask(id, this.maskFor(id).data)
    this.scheduleSave(id)
    this.requestRender()
    this.emit()
  }

  // ----- saving ----------------------------------------------------------

  private scheduleSave(id: string) {
    const t = this.saveTimers.get(id)
    if (t) clearTimeout(t)
    this.saveTimers.set(id, setTimeout(() => this.save(id), SAVE_DELAY))
  }

  private save(id: string) {
    this.saveTimers.delete(id)
    const m = this.masks.get(id)
    if (m) repo.saveMask(this.photoId, id, m).catch((err) => console.error('Saving the painted area failed', err))
  }

  flushSaves(): void {
    for (const [id, t] of this.saveTimers) {
      clearTimeout(t)
      this.save(id)
    }
  }

  // ----- rendering -------------------------------------------------------

  private renderQueued = false
  private renderRunning = false

  requestRender(): void {
    if (!this.loaded || this.disposed) return
    this.renderQueued = true
    if (!this.renderRunning) void this.renderLoop()
  }

  private async renderLoop() {
    this.renderRunning = true
    this.rendering = true
    this.emit()
    try {
      while (this.renderQueued && !this.disposed) {
        this.renderQueued = false
        await this.renderOnce()
      }
      this.error = null
    } catch (err) {
      console.error(err)
      this.error = "The paint preview couldn't be drawn. Try closing other tabs, then reopen this photo."
    } finally {
      this.renderRunning = false
      this.rendering = false
      if (!this.disposed) this.emit()
    }
  }

  private spec(s: SurfacePaint): PaintLayerSpec {
    return { id: s.id, hex: s.hex!, sheen: s.sheen }
  }

  private key(list: SurfacePaint[]): string {
    const light = this.light ? this.light.map((g) => g.toFixed(4)).join(',') : ''
    return `${light}#` + list.map((s) => `${s.id}:${s.hex}:${s.sheen}:${this.versions.get(s.id) ?? 0}`).join('|')
  }

  /** Preview the room under other light (null = as photographed). Re-renders everything. */
  setLight(gains: Gains | null): void {
    const same = (a: Gains | null, b: Gains | null) => (!a && !b) || (!!a && !!b && a.every((v, i) => Math.abs(v - b[i]) < 1e-6))
    if (same(gains, this.light)) return
    this.light = gains
    this.requestRender()
  }

  private async renderOnce() {
    const active = this.surfaces.find((s) => s.id === this.activeId)
    const editing = active && active.hex && !active.hidden ? active : null
    const shown = (s: SurfacePaint) => !!s.hex && !s.hidden && s.id !== editing?.id && this.hasArea(s.id)
    const at = editing ? this.surfaces.indexOf(editing) : this.surfaces.length
    const below = this.surfaces.slice(0, at).filter(shown)
    const above = editing ? this.surfaces.slice(at + 1).filter(shown) : []
    const afterKey = this.key(below)
    const aboveKey = this.key(above)
    const layerKey = editing ? this.key([editing]) : ''
    const put = (c: HTMLCanvasElement, px: Uint8ClampedArray) =>
      ctx2d(c).putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, this.width, this.height), 0, 0)
    const jobs: Promise<void>[] = []
    const light = this.light
    if (!light) {
      if (this.before) this.before.width = this.before.height = 0
      this.before = null
      this.beforeKey = ''
    } else if (this.beforeKey !== this.key([])) {
      const beforeKey = this.key([])
      jobs.push(this.client.composite([], false, light).then((px) => {
        if (this.disposed) return
        this.before ??= makeCanvas(this.width, this.height)
        put(this.before, px)
        this.beforeKey = beforeKey
      }))
    }
    if (afterKey !== this.afterKey || !this.after) {
      jobs.push(this.client.composite(below.map((s) => this.spec(s)), false, light).then((px) => {
        if (this.disposed) return
        this.after ??= makeCanvas(this.width, this.height)
        put(this.after, px)
        this.afterKey = afterKey
        this.afterVersion++
      }))
    }
    if (!above.length) {
      this.aboveKey = ''
      if (this.aboveCanvas) this.aboveCanvas.width = this.aboveCanvas.height = 0
      this.aboveCanvas = null
    } else if (aboveKey !== this.aboveKey) {
      jobs.push(this.client.composite(above.map((s) => this.spec(s)), true, light).then((px) => {
        if (this.disposed) return
        this.aboveCanvas ??= makeCanvas(this.width, this.height)
        put(this.aboveCanvas, px)
        this.aboveKey = aboveKey
      }))
    }
    if (editing && layerKey !== this.layerKey) {
      jobs.push(this.client.layer(this.spec(editing), light).then((px) => {
        if (this.disposed || this.activeId !== editing.id) return
        this.layerCanvas ??= makeCanvas(this.width, this.height)
        put(this.layerCanvas, px)
        this.layerKey = layerKey
        this.layerReady = true
        this.refreshLive({ x0: 0, y0: 0, x1: this.width, y1: this.height })
      }))
    }
    if (!editing) this.layerReady = false
    await Promise.all(jobs)
    if (jobs.length) this.onRedraw()
  }

  /** Redraw the area tint and live preview of the active surface inside `r`. */
  private refreshCanvases(r: Rect) {
    if (isEmptyRect(r) || !this.activeId) return
    const mask = this.masks.get(this.activeId)
    if (!mask) return
    this.maskCanvas ??= makeCanvas(this.width, this.height)
    const w = r.x1 - r.x0, h = r.y1 - r.y0
    const img = new ImageData(w, h)
    const [tr, tg, tb] = AREA_TINT
    for (let y = 0; y < h; y++) {
      let i = (r.y0 + y) * this.width + r.x0, o = y * w * 4
      for (let x = 0; x < w; x++, i++, o += 4) {
        img.data[o] = tr; img.data[o + 1] = tg; img.data[o + 2] = tb
        img.data[o + 3] = mask.data[i]
      }
    }
    ctx2d(this.maskCanvas).putImageData(img, r.x0, r.y0)
    this.refreshLive(r)
  }

  private refreshLive(r: Rect) {
    if (!this.layerReady || !this.layerCanvas || !this.maskCanvas) return
    this.liveCanvas ??= makeCanvas(this.width, this.height)
    const c = ctx2d(this.liveCanvas)
    const w = r.x1 - r.x0, h = r.y1 - r.y0
    c.save()
    // Clip first: 'destination-in' otherwise clears the whole canvas outside the
    // drawn rectangle, which wiped earlier parts of a stroke (only the latest
    // stamp, a "dot", stayed visible until the pencil lifted).
    c.beginPath()
    c.rect(r.x0, r.y0, w, h)
    c.clip()
    c.clearRect(r.x0, r.y0, w, h)
    c.drawImage(this.layerCanvas, r.x0, r.y0, w, h, r.x0, r.y0, w, h)
    c.globalCompositeOperation = 'destination-in'
    c.drawImage(this.maskCanvas, r.x0, r.y0, w, h, r.x0, r.y0, w, h)
    c.restore()
  }

  private rebuildMaskCanvas() {
    if (this.maskCanvas) ctx2d(this.maskCanvas).clearRect(0, 0, this.width, this.height)
    this.refreshCanvases({ x0: 0, y0: 0, x1: this.width, y1: this.height })
  }

  /** Bumped by every finished edit (for callers that keep a copy of the painted look). */
  editVersion = 0

  /**
   * Draw the painted room as it looks when finished (no area tint), including
   * the surface being edited. False when the paint isn't fully drawn yet.
   */
  drawPainted(ctx: CanvasRenderingContext2D): boolean {
    if (!this.after) return false
    ctx.drawImage(this.after, 0, 0)
    const active = this.surfaces.find((s) => s.id === this.activeId)
    if (active && active.hex && !active.hidden) {
      if (!this.layerReady || !this.liveCanvas) return false
      ctx.drawImage(this.liveCanvas, 0, 0)
      if (this.aboveCanvas) ctx.drawImage(this.aboveCanvas, 0, 0)
    }
    return true
  }

  /** Draw the surface being edited, in image coordinates (called by the viewer). */
  drawActive(ctx: CanvasRenderingContext2D): void {
    const active = this.surfaces.find((s) => s.id === this.activeId)
    if (!active) return
    const painted = !!active.hex && !active.hidden
    if (painted && this.layerReady && this.liveCanvas) ctx.drawImage(this.liveCanvas, 0, 0)
    if (this.aboveCanvas) ctx.drawImage(this.aboveCanvas, 0, 0)
    if ((this.showArea || !painted || !this.layerReady) && this.maskCanvas) {
      ctx.save()
      ctx.globalAlpha = AREA_ALPHA
      ctx.drawImage(this.maskCanvas, 0, 0)
      ctx.restore()
    }
  }
}
