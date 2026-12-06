/**
 * Room backups: one file holding a room with all its photos, painted areas,
 * schemes, ideas and clean-ups, plus the saved (favorite) colors.
 *
 * Used to keep a copy safe and to move rooms between browsers. That matters
 * on the iPad: the app added to the Home Screen keeps its own storage,
 * separate from Safari's, so rooms made in Safari are moved across with a backup.
 *
 * File layout (all little-endian):
 *   8 bytes  "PVROOM01"
 *   4 bytes  length of the JSON header in bytes
 *   n bytes  JSON header (UTF-8)
 *   ...      binary parts (photos, masks), back to back
 * In the header, binary values are replaced by {"$bin": i, "kind": ...}
 * pointing at parts[i] = { offset, length, type }, offsets counted from the
 * start of the binary section.
 *
 * Importing always gives the room and everything in it new ids, so importing
 * the same backup twice makes a copy instead of overwriting.
 */
import type { PaintDB, Project } from './db'
import { newId } from './repo'

const MAGIC = 'PVROOM01'
export const BACKUP_EXTENSION = '.paintroom'

type TypedArrayName = 'Uint8Array' | 'Uint8ClampedArray' | 'Uint16Array' | 'Int16Array' | 'Uint32Array' | 'Int32Array' | 'Float32Array' | 'Float64Array'
const TYPED: Record<TypedArrayName, new (b: ArrayBuffer) => ArrayBufferView> = {
  Uint8Array, Uint8ClampedArray, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array,
}

interface PartRef { $bin: number; kind: 'blob' | TypedArrayName }
interface Part { offset: number; length: number; type: string }

interface RoomTables {
  project: Project
  photos: unknown[]
  photoSettings: unknown[]
  surfaces: unknown[]
  masks: unknown[]
  detections: unknown[]
  cleanups: unknown[]
  fixed: unknown[]
  schemes: unknown[]
  roomSizes: unknown[]
  photoViews: unknown[]
  roomViews: unknown[]
  favorites: unknown[]
}

interface Header {
  app: 'paint-visualizer'
  format: 1
  exportedAt: number
  dbVersion: number
  room: RoomTables
  parts: Part[]
}

/** Read a Blob's bytes (works in browsers and in the test environment). */
async function bytesOf(b: Blob): Promise<ArrayBuffer> {
  if (typeof b.arrayBuffer === 'function') return b.arrayBuffer()
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as ArrayBuffer)
    r.onerror = () => reject(r.error)
    r.readAsArrayBuffer(b)
  })
}

const isBlob = (v: unknown): v is Blob => typeof Blob !== 'undefined' && v instanceof Blob

/** Everything stored for one room, read in one transaction. */
async function readRoom(db: PaintDB, projectId: string): Promise<RoomTables> {
  return db.transaction('r', [db.projects, db.photos, db.photoSettings, db.surfaces, db.masks, db.detections, db.cleanups, db.fixed, db.schemes, db.roomSizes, db.photoViews, db.roomViews, db.favorites], async () => {
    const project = await db.projects.get(projectId)
    if (!project) throw new Error('That room no longer exists.')
    const photos = await db.photos.where('projectId').equals(projectId).toArray()
    const photoIds = photos.map((p) => p.id)
    const some = <T>(rows: (T | undefined)[]) => rows.filter((r): r is T => r !== undefined)
    return {
      project,
      photos,
      photoSettings: some(await db.photoSettings.bulkGet(photoIds)),
      surfaces: await db.surfaces.where('projectId').equals(projectId).toArray(),
      masks: await db.masks.where('photoId').anyOf(photoIds).toArray(),
      detections: some(await db.detections.bulkGet(photoIds)),
      cleanups: some(await db.cleanups.bulkGet(photoIds)),
      fixed: await db.fixed.where('projectId').equals(projectId).toArray(),
      schemes: await db.schemes.where('projectId').equals(projectId).toArray(),
      roomSizes: some([await db.roomSizes.get(projectId)]),
      photoViews: some(await db.photoViews.bulkGet(photoIds)),
      roomViews: some([await db.roomViews.get(projectId)]),
      favorites: await db.favorites.toArray(),
    }
  })
}

/** Make a backup file (as a Blob) of one room. */
export async function exportRoom(db: PaintDB, projectId: string): Promise<Blob> {
  const room = await readRoom(db, projectId)
  const chunks: BlobPart[] = []
  const parts: Part[] = []
  let offset = 0
  const add = (data: Blob | ArrayBufferView, type: string): number => {
    const length = isBlob(data) ? data.size : data.byteLength
    // Copy typed arrays so a view onto a bigger buffer only writes its own bytes.
    chunks.push(isBlob(data) ? data : new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + length) as ArrayBuffer))
    parts.push({ offset, length, type })
    offset += length
    return parts.length - 1
  }
  const encode = (v: unknown): unknown => {
    if (isBlob(v)) return { $bin: add(v, v.type), kind: 'blob' } satisfies PartRef
    if (ArrayBuffer.isView(v)) {
      const name = v.constructor.name as TypedArrayName
      if (!(name in TYPED)) throw new Error(`Can't back up ${name}`)
      return { $bin: add(v, ''), kind: name } satisfies PartRef
    }
    if (Array.isArray(v)) return v.map(encode)
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, x] of Object.entries(v)) out[k] = encode(x)
      return out
    }
    return v
  }
  const encoded = encode(room) as RoomTables
  const header: Header = { app: 'paint-visualizer', format: 1, exportedAt: Date.now(), dbVersion: db.verno, room: encoded, parts }
  const json = new TextEncoder().encode(JSON.stringify(header))
  const len = new Uint8Array(4)
  new DataView(len.buffer).setUint32(0, json.byteLength, true)
  return new Blob([new TextEncoder().encode(MAGIC), len, json, ...chunks], { type: 'application/octet-stream' })
}

export class BackupError extends Error {}

/** Read a backup file's header and binary parts. */
async function parse(file: Blob): Promise<{ room: RoomTables; decode: (v: unknown) => unknown }> {
  const notBackup = () => new BackupError("That file isn't a Paint Visualizer room backup.")
  if (file.size < 12) throw notBackup()
  const start = new Uint8Array(await bytesOf(file.slice(0, 12)))
  if (new TextDecoder().decode(start.slice(0, 8)) !== MAGIC) throw notBackup()
  const headerLength = new DataView(start.buffer).getUint32(8, true)
  if (12 + headerLength > file.size) throw new BackupError('That backup file is incomplete. Try saving it again.')
  let header: Header
  try {
    header = JSON.parse(new TextDecoder().decode(await bytesOf(file.slice(12, 12 + headerLength))))
  } catch {
    throw notBackup()
  }
  if (header.app !== 'paint-visualizer' || !header.room?.project) throw notBackup()
  if (header.format > 1) throw new BackupError('That backup was made by a newer version of the app. Reload the app and try again.')
  const base = 12 + headerLength
  const all = await bytesOf(file.slice(base))
  if (header.parts.some((p) => p.offset + p.length > all.byteLength)) throw new BackupError('That backup file is incomplete. Try saving it again.')
  const decode = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(decode)
    if (v && typeof v === 'object') {
      const ref = v as PartRef
      if (typeof ref.$bin === 'number' && ref.kind) {
        const p = header.parts[ref.$bin]
        const bytes = all.slice(p.offset, p.offset + p.length)
        if (ref.kind === 'blob') return new Blob([bytes], { type: p.type })
        const Ctor = TYPED[ref.kind]
        if (!Ctor) throw notBackup()
        return new Ctor(bytes)
      }
      const out: Record<string, unknown> = {}
      for (const [k, x] of Object.entries(v)) out[k] = decode(x)
      return out
    }
    return v
  }
  return { room: header.room, decode }
}

/* eslint-disable @typescript-eslint/no-explicit-any -- rows are copied through with ids swapped */
/** Add a room from a backup file. Returns the new room. */
export async function importRoom(db: PaintDB, file: Blob): Promise<Project> {
  const { room: raw, decode } = await parse(file)
  const room = decode(raw) as { [K in keyof RoomTables]: any }
  const projectId = newId()
  const photoIds = new Map<string, string>()
  const surfaceIds = new Map<string, string>()
  const fixedIds = new Map<string, string>()
  const schemeIds = new Map<string, string>()
  const mapId = (m: Map<string, string>, old: string) => {
    if (!m.has(old)) m.set(old, newId())
    return m.get(old)!
  }
  const photo = (old: string | undefined) => (old === undefined ? undefined : photoIds.get(old))
  const now = Date.now()

  const project: Project = { ...room.project, id: projectId, updatedAt: now, coverPhotoId: photo(room.project.coverPhotoId) }
  if (project.coverPhotoId === undefined) delete project.coverPhotoId
  const photos = (room.photos ?? []).map((p: any) => ({ ...p, id: mapId(photoIds, p.id), projectId }))
  const surfaces = (room.surfaces ?? []).map((s: any) => ({ ...s, id: mapId(surfaceIds, s.id), projectId }))
  const known = <T extends { photoId?: string }>(rows: T[]) => rows.filter((r) => r.photoId !== undefined && photoIds.has(r.photoId))
  const byPhoto = (rows: any[]) => known(rows ?? []).map((r: any) => ({ ...r, photoId: photo(r.photoId) }))
  const masks = known(room.masks ?? [])
    .filter((m: any) => surfaceIds.has(m.surfaceId))
    .map((m: any) => ({ ...m, photoId: photo(m.photoId), surfaceId: surfaceIds.get(m.surfaceId) }))
  const fixed = (room.fixed ?? []).map((f: any) => {
    const row = { ...f, id: mapId(fixedIds, f.id), projectId }
    if (f.photoId !== undefined) row.photoId = photo(f.photoId)
    if (row.photoId === undefined) delete row.photoId
    return row
  })
  const schemes = (room.schemes ?? []).map((s: any) => ({
    ...s, id: mapId(schemeIds, s.id), projectId,
    entries: (s.entries ?? []).map((e: any) => ({ ...e, surfaceId: surfaceIds.get(e.surfaceId) ?? e.surfaceId })),
  }))
  const perRoom = (rows: any[]) => (rows ?? []).map((r: any) => ({ ...r, projectId }))

  await db.transaction('rw', [db.projects, db.photos, db.photoSettings, db.surfaces, db.masks, db.detections, db.cleanups, db.fixed, db.schemes, db.roomSizes, db.photoViews, db.roomViews, db.favorites], async () => {
    await db.projects.add(project)
    await db.photos.bulkAdd(photos)
    await db.photoSettings.bulkPut(byPhoto(room.photoSettings))
    await db.surfaces.bulkAdd(surfaces)
    await db.masks.bulkPut(masks)
    await db.detections.bulkPut(byPhoto(room.detections))
    await db.cleanups.bulkPut(byPhoto(room.cleanups))
    await db.fixed.bulkAdd(fixed)
    await db.schemes.bulkAdd(schemes)
    await db.roomSizes.bulkPut(perRoom(room.roomSizes))
    await db.photoViews.bulkPut(byPhoto(room.photoViews))
    await db.roomViews.bulkPut(perRoom(room.roomViews))
    // Saved colors: add any this device doesn't have yet.
    const favs = (room.favorites ?? []) as { code: string; addedAt: number }[]
    const have = new Set(await db.favorites.toCollection().primaryKeys())
    await db.favorites.bulkAdd(favs.filter((f) => f && typeof f.code === 'string' && !have.has(f.code)))
  })
  return project
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** "Living room.paintroom" without characters that trouble file systems. */
export function backupFileName(roomName: string): string {
  return (roomName.replace(/[\\/:*?"<>|]+/g, '').slice(0, 80).trim() || 'Room') + BACKUP_EXTENSION
}
