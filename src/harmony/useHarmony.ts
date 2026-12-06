/**
 * State for colour ideas in one room: its fixed elements, palettes that suit
 * them, applying a palette (with undo) and Surprise me.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { Catalog } from '../catalog/catalog'
import type { FixedElement, Photo, Surface } from '../projects/db'
import { repo } from '../projects/repo'
import type { PhotoImage } from '../photo/usePhotoImage'
import { sampleAverage } from '../color/sample'
import { rgbToHex } from '../color/lab'
import { buildProfile, checkFit, checkPalette, hasLocks, neutralsFor, type RoleColors, lockedSuggestions, lockedSurprise, moodPalette, suggestPalettes, surprisePalette, type Locks, type MoodId, type Palette, type PaletteRole, type RoomProfile, type Scheme } from './palettes'
import type { CatalogColor } from '../catalog/catalog'
import { colorsInMask } from './sample'
import { colorOf } from '../paint/surfaceColor'
import type { CloseUpResult } from './CloseUpDialog'


/** Recent surprise wall colours per room, so the next ones are different (for this visit). */
const recentSurprises = new Map<string, { codes: string[]; last?: Scheme }>()
const RECENT = 20
/** Surprises shown in each room this visit, so Back and Forward can return to them. */
export interface SurpriseHistory { list: Palette[]; index: number }
const surpriseHistory = new Map<string, SurpriseHistory>()
const MAX_HISTORY = 40
/** Colours locked in each room (this visit): Surprise me and the suggestions keep them. */
const roomLocks = new Map<string, Locks>()
/** The mood chosen for Surprise me in each room (this visit). */
const roomMood = new Map<string, MoodId | null>()

const round = (colors: { hex: string; weight: number }[]) => colors.map((c) => ({ hex: c.hex, weight: Math.round(c.weight * 1000) / 1000 }))

export type Role = 'walls' | 'trim' | 'ceiling' | 'door'

/** Which palette colour each surface gets: by kind, and custom surfaces named "accent" get the accent. */
export function roleOf(s: Surface): Role | null {
  if (s.kind === 'walls' || s.kind === 'trim' || s.kind === 'ceiling' || s.kind === 'door') return s.kind
  return /accent/i.test(s.name) ? 'door' : null
}

export function useHarmony(opts: {
  projectId: string
  photo: Photo
  image: PhotoImage | null
  catalog: Catalog | null
  surfaces: Surface[]
}) {
  const { projectId, photo, image, catalog, surfaces } = opts
  const all = useLiveQuery(() => repo.listFixed(projectId), [projectId])
  const elements = useMemo(() => (all ?? []).filter((e) => !e.hidden), [all])

  const profile: RoomProfile = useMemo(() => buildProfile(elements.map((e) => ({ label: e.label, colors: e.colors }))), [elements])
  const [locks, setLocksState] = useState<Locks>(() => roomLocks.get(projectId) ?? {})
  const toggleLock = useCallback((role: PaletteRole, color: CatalogColor) => {
    setLocksState((prev) => {
      const next = { ...prev }
      if (prev[role]?.code === color.code) delete next[role]
      else next[role] = color
      roomLocks.set(projectId, next)
      return next
    })
  }, [projectId])
  const unlockAll = useCallback(() => { roomLocks.set(projectId, {}); setLocksState({}) }, [projectId])
  const basePalettes = useMemo(() => (catalog ? suggestPalettes(catalog, profile) : []), [catalog, profile])
  const palettes = useMemo(() => (catalog ? lockedSuggestions(catalog, profile, locks, basePalettes) : []), [catalog, profile, locks, basePalettes])
  const floorHex = useMemo(() => {
    const floor = elements.find((e) => /floor|rug/i.test(e.label))
    return floor?.colors[0]?.hex
  }, [elements])

  // ----- applying palettes -----
  const [appliedId, setAppliedId] = useState<string | null>(null)
  const [history, setHistoryState] = useState<SurpriseHistory>(() => surpriseHistory.get(projectId) ?? { list: [], index: -1 })
  const setHistory = useCallback((h: SurpriseHistory) => { surpriseHistory.set(projectId, h); setHistoryState(h) }, [projectId])
  const surprise = history.list[history.index] ?? null
  const [mood, setMoodState] = useState<MoodId | null>(() => roomMood.get(projectId) ?? null)
  const setMood = useCallback((m: MoodId | null) => { roomMood.set(projectId, m); setMoodState(m) }, [projectId])
  const undoRef = useRef<{ id: string; code?: string }[] | null>(null)
  const [canUndo, setCanUndo] = useState(false)
  const surfacesRef = useRef(surfaces)
  surfacesRef.current = surfaces

  const apply = useCallback((p: Palette) => {
    const prev: { id: string; code?: string }[] = []
    const next: { id: string; colorCode: string }[] = []
    for (const s of surfacesRef.current) {
      const role = roleOf(s)
      if (!role) continue
      prev.push({ id: s.id, code: s.colorCode })
      next.push({ id: s.id, colorCode: p[role].code })
    }
    void repo.setSurfaceColors(next)
    // Keep the state from before the first of a run of palettes, so Undo goes back to the person's own colours.
    if (!undoRef.current) undoRef.current = prev
    setAppliedId(p.id)
    setCanUndo(true)
  }, [])

  const undo = useCallback(() => {
    void repo.setSurfaceColors((undoRef.current ?? []).map((s) => ({ id: s.id, colorCode: s.code })))
    undoRef.current = null
    setCanUndo(false)
    setAppliedId(null)
  }, [])

  // A colour chosen by hand ends the run: Undo is then for that change, not the palette.
  const roleCodes = surfaces.filter((s) => roleOf(s)).map((s) => s.colorCode).join(',')
  const lastApplied = useRef<{ id: string; codes: string } | null>(null)
  useEffect(() => {
    if (!appliedId) return
    const p = [surprise, ...palettes].find((x) => x?.id === appliedId)
    if (!p) return
    const expected = surfaces.filter((s) => roleOf(s)).map((s) => p[roleOf(s)!].code).join(',')
    if (roleCodes === expected) lastApplied.current = { id: appliedId, codes: roleCodes }
    else if (lastApplied.current?.id === appliedId) { setAppliedId(null); setCanUndo(false); undoRef.current = null }
  }, [roleCodes, appliedId, surprise, palettes, surfaces])

  const surpriseMe = useCallback((): Palette | null => {
    if (!catalog) return null
    const recent = recentSurprises.get(projectId) ?? { codes: [] }
    // Also skip whatever is on the walls now.
    const walls = surfacesRef.current.find((s) => s.kind === 'walls')?.colorCode
    const avoid = new Set([...recent.codes, ...(walls ? [walls] : [])])
    const p = hasLocks(locks)
      ? lockedSurprise(catalog, profile, locks, Math.random, avoid, mood, recent.last)
      : (mood && moodPalette(catalog, profile, mood, Math.random, avoid)) || surprisePalette(catalog, profile, Math.random, avoid, recent.last)
    if (!p) return null
    // With the walls locked it's the door that changes, so remember doors too.
    recentSurprises.set(projectId, { codes: [...recent.codes, locks.walls ? p.door.code : p.walls.code].slice(-RECENT), last: p.scheme })
    // A new surprise always goes at the end, so going back and then tapping Surprise me loses nothing.
    const list = [...history.list, p].slice(-MAX_HISTORY)
    setHistory({ list, index: list.length - 1 })
    apply(p)
    return p
  }, [catalog, profile, projectId, apply, history, setHistory, mood, locks])

  /** Go back (-1) or forward (+1) through this visit's surprises, putting that palette on the room. */
  const stepSurprise = useCallback((dir: -1 | 1): Palette | null => {
    const index = history.index + dir
    const p = history.list[index]
    if (!p) return null
    setHistory({ list: history.list, index })
    apply(p)
    return p
  }, [history, setHistory, apply])
  const surpriseStep = { index: history.index, count: history.list.length }

  // ----- fixed elements -----
  const addFromMask = useCallback(async (mask: Uint8Array, label: string) => {
    if (!image) return false
    const colors = colorsInMask(image.display, image.base.width, image.base.height, mask)
    if (!colors.length) return false
    await repo.addFixed({ projectId, label, source: 'photo', photoId: photo.id, colors: round(colors) })
    return true
  }, [image, projectId, photo.id])

  const addCloseUp = useCallback((r: CloseUpResult) => {
    void repo.addFixed({ projectId, label: r.label, source: 'closeup', colors: r.colors, thumb: r.thumb })
  }, [projectId])

  const removeElement = useCallback((id: string) => void repo.removeFixed(id), [])

  const removeSwatch = useCallback((id: string, index: number) => {
    const e = elements.find((x) => x.id === id)
    if (!e || e.colors.length < 2) return
    const rest = e.colors.filter((_, i) => i !== index)
    const total = rest.reduce((s, c) => s + c.weight, 0) || 1
    void repo.updateFixed(id, { colors: round(rest.map((c) => ({ hex: c.hex, weight: c.weight / total }))) })
  }, [elements])

  const [repicking, setRepicking] = useState<{ id: string; index: number } | null>(null)
  /** Replace the swatch being re-picked with the colour at a point of the photo. */
  const repickAt = useCallback((p: { x: number; y: number }) => {
    if (!repicking || !image) return
    const e = elements.find((x) => x.id === repicking.id)
    const ctx = image.display.getContext('2d', { willReadFrequently: true })
    if (!e || !ctx || p.x < 0 || p.y < 0 || p.x >= image.display.width || p.y >= image.display.height) return
    const r = 4, patch = ctx.getImageData(Math.floor(p.x) - r, Math.floor(p.y) - r, 2 * r + 1, 2 * r + 1)
    const rgb = sampleAverage({ width: patch.width, height: patch.height, data: patch.data }, r, r, r)
    if (!rgb) return
    void repo.updateFixed(e.id, { colors: e.colors.map((c, i) => (i === repicking.index ? { ...c, hex: rgbToHex(rgb) } : c)) })
    setRepicking(null)
  }, [repicking, image, elements])

  // ----- palette check and neutrals for the colours on the photo now -----
  const current: RoleColors = useMemo(() => {
    const out: RoleColors = {}
    for (const s of surfaces) {
      const role = roleOf(s), c = colorOf(catalog, s)
      // Walls by kind win over a custom "accent" surface for the same role.
      if (role && c && (!out[role] || s.kind === role)) out[role] = c
    }
    return out
  }, [surfaces, catalog])
  const issues = useMemo(() => (catalog ? checkPalette(catalog, profile, current) : []), [catalog, profile, current])
  const neutrals = useMemo(() => (catalog ? neutralsFor(catalog, profile, current.walls) : null), [catalog, profile, current.walls])
  /** The last swap, so it can be undone. */
  const [swapUndo, setSwapUndo] = useState<{ id: string; code?: string }[] | null>(null)
  /** Put one colour on every surface with that role (a swap from the check, or a neutral). */
  const swapRole = useCallback((role: Role, color: CatalogColor) => {
    const targets = surfacesRef.current.filter((s) => roleOf(s) === role)
    if (!targets.length) return false
    setSwapUndo(targets.map((s) => ({ id: s.id, code: s.colorCode })))
    void repo.setSurfaceColors(targets.map((s) => ({ id: s.id, colorCode: color.code })))
    return true
  }, [])
  const undoSwap = useCallback(() => {
    if (!swapUndo) return
    void repo.setSurfaceColors(swapUndo.map((s) => ({ id: s.id, colorCode: s.code })))
    setSwapUndo(null)
  }, [swapUndo])
  const hasRole = useMemo(() => {
    const r = new Set<Role>()
    for (const s of surfaces) { const x = roleOf(s); if (x) r.add(x) }
    return r
  }, [surfaces])

  const fitOf = useCallback((lab: { L: number; a: number; b: number }) => checkFit(lab, profile), [profile])

  return {
    elements, profile, palettes, floorHex,
    appliedId, surprise, surpriseStep, mood, setMood, locks, toggleLock, unlockAll, stepSurprise, canUndo, apply, undo, surpriseMe,
    addFromMask, addCloseUp, removeElement, removeSwatch,
    repicking, setRepicking, repickAt, fitOf,
    current, issues, neutrals, swapRole, canUndoSwap: swapUndo !== null, undoSwap, hasRole,
  }
}

export type Harmony = ReturnType<typeof useHarmony>
export type { FixedElement }
