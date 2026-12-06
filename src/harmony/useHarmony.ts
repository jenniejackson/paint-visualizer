/**
 * State for colour ideas in one room: its fixed elements, palettes that suit
 * them, applying a palette (with undo) and Surprise me.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { Catalog } from '../catalog/catalog'
import type { FixedElement, Photo, Surface } from '../projects/db'
import { repo } from '../projects/repo'
import type { DetectedMask } from '../paint/useDetection'
import type { PhotoImage } from '../photo/usePhotoImage'
import { sampleAverage } from '../color/sample'
import { rgbToHex } from '../color/lab'
import { buildProfile, checkFit, moodPalette, suggestPalettes, surprisePalette, type MoodId, type Palette, type RoomProfile, type Scheme } from './palettes'
import { colorsInMask } from './sample'
import type { CloseUpResult } from './CloseUpDialog'

/** Detected regions that are fixed elements (not painted), and their names. */
const FIXED_REGIONS = [['floor', 'Floor'], ['cabinets', 'Cabinets']] as const
/** Ignore detected regions smaller than this share of the photo. */
const MIN_AREA = 0.015

/** Recent surprise wall colours per room, so the next ones are different (for this visit). */
const recentSurprises = new Map<string, { codes: string[]; last?: Scheme }>()
const RECENT = 20
/** Surprises shown in each room this visit, so Back and Forward can return to them. */
export interface SurpriseHistory { list: Palette[]; index: number }
const surpriseHistory = new Map<string, SurpriseHistory>()
const MAX_HISTORY = 40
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
  detected: DetectedMask[] | null
  /** The ideas panel is open (detected elements are only read then). */
  active: boolean
}) {
  const { projectId, photo, image, catalog, surfaces, detected, active } = opts
  const all = useLiveQuery(() => repo.listFixed(projectId), [projectId])
  const elements = useMemo(() => (all ?? []).filter((e) => !e.hidden), [all])

  // The floor and cabinets found by detection become fixed elements the first time ideas are opened.
  const adding = useRef(new Set<string>())
  useEffect(() => {
    if (!active || !all || !detected || !image) return
    for (const [kind, label] of FIXED_REGIONS) {
      const key = `${photo.id}:${kind}`
      const m = detected.find((d) => d.kind === kind)
      if (!m || m.area < MIN_AREA || adding.current.has(key) || all.some((e) => e.photoId === photo.id && e.regionKind === kind)) continue
      adding.current.add(key)
      const colors = colorsInMask(image.display, image.base.width, image.base.height, m.data)
      if (colors.length) void repo.addFixed({ projectId, label, source: 'detected', photoId: photo.id, regionKind: kind, colors: round(colors) })
    }
  }, [active, all, detected, image, photo.id, projectId])

  const profile: RoomProfile = useMemo(() => buildProfile(elements.map((e) => ({ label: e.label, colors: e.colors }))), [elements])
  const palettes = useMemo(() => (catalog ? suggestPalettes(catalog, profile) : []), [catalog, profile])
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
    const p = (mood && moodPalette(catalog, profile, mood, Math.random, avoid)) || surprisePalette(catalog, profile, Math.random, avoid, recent.last)
    if (!p) return null
    recentSurprises.set(projectId, { codes: [...recent.codes, p.walls.code].slice(-RECENT), last: p.scheme })
    // A new surprise always goes at the end, so going back and then tapping Surprise me loses nothing.
    const list = [...history.list, p].slice(-MAX_HISTORY)
    setHistory({ list, index: list.length - 1 })
    apply(p)
    return p
  }, [catalog, profile, projectId, apply, history, setHistory, mood])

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

  const fitOf = useCallback((lab: { L: number; a: number; b: number }) => checkFit(lab, profile), [profile])

  return {
    elements, profile, palettes, floorHex,
    appliedId, surprise, surpriseStep, mood, setMood, stepSurprise, canUndo, apply, undo, surpriseMe,
    addFromMask, addCloseUp, removeElement, removeSwatch,
    repicking, setRepicking, repickAt, fitOf,
  }
}

export type Harmony = ReturnType<typeof useHarmony>
export type { FixedElement }
