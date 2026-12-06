/** Project and photo operations. All writes bump the project's `updatedAt` (autosave). */
import { db as defaultDb, type Cleanup, type CleanupPatch, type Detection, type FixedElement, type PaintDB, type Photo, type PhotoView, type RoomView, type Project, type RoomSizeRecord, type Scheme, type SchemeEntry, type Surface, type SurfaceKind, type WhiteBalance } from './db'
import { DEFAULT_ROOM, type RoomSize } from '../schemes/estimate'
import type { Sheen } from '../color/recolor'
import { decodeMask, encodeLabels, encodeMask, isMaskEmpty, type Mask } from '../mask'
import { DETECTION_VERSION } from '../ml/regions'

/** The surfaces every room starts with, and their usual sheens. */
export const DEFAULT_SURFACES: { name: string; kind: SurfaceKind; sheen: Sheen }[] = [
  { name: 'Walls', kind: 'walls', sheen: 'eggshell' },
  { name: 'Trim', kind: 'trim', sheen: 'semi-gloss' },
  { name: 'Ceiling', kind: 'ceiling', sheen: 'flat' },
  { name: 'Doors', kind: 'door', sheen: 'semi-gloss' },
]

/** How many recently used colours to keep. */
export const MAX_RECENTS = 24

export function newId(): string {
  return crypto.randomUUID()
}

/** Ask the browser not to evict our data under storage pressure (Safari can otherwise clear it). */
export async function requestPersistentStorage(): Promise<void> {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist()
  } catch {
    /* best effort */
  }
}

export function makeRepo(db: PaintDB) {
  const touch = (projectId: string) => db.projects.update(projectId, { updatedAt: Date.now() })

  return {
    async createProject(name: string): Promise<Project> {
      const now = Date.now()
      const project: Project = { id: newId(), name: name.trim() || 'Untitled room', createdAt: now, updatedAt: now }
      await db.projects.add(project)
      return project
    },

    async renameProject(id: string, name: string): Promise<void> {
      const trimmed = name.trim()
      if (!trimmed) return
      await db.projects.update(id, { name: trimmed, updatedAt: Date.now() })
    },

    async deleteProject(id: string): Promise<void> {
      await db.transaction('rw', [db.projects, db.photos, db.photoSettings, db.surfaces, db.masks, db.detections, db.cleanups, db.fixed, db.schemes, db.roomSizes, db.photoViews, db.roomViews], async () => {
        const photoIds = await db.photos.where('projectId').equals(id).primaryKeys()
        await db.photoSettings.bulkDelete(photoIds)
        await db.cleanups.bulkDelete(photoIds)
        await db.detections.bulkDelete(photoIds)
        await db.masks.where('photoId').anyOf(photoIds).delete()
        await db.surfaces.where('projectId').equals(id).delete()
        await db.fixed.where('projectId').equals(id).delete()
        await db.schemes.where('projectId').equals(id).delete()
        await db.roomSizes.delete(id)
        await db.photoViews.bulkDelete(photoIds)
        await db.roomViews.delete(id)
        await db.photos.where('projectId').equals(id).delete()
        await db.projects.delete(id)
      })
    },

    listProjects(): Promise<Project[]> {
      return db.projects.orderBy('updatedAt').reverse().toArray()
    },

    listPhotos(projectId: string): Promise<Photo[]> {
      return db.photos.where('[projectId+createdAt]').between([projectId, -Infinity], [projectId, Infinity]).toArray()
    },

    async addPhoto(photo: Omit<Photo, 'id' | 'createdAt'>): Promise<Photo> {
      const full: Photo = { ...photo, id: newId(), createdAt: Date.now() }
      await db.transaction('rw', db.projects, db.photos, async () => {
        await db.photos.add(full)
        await touch(photo.projectId)
      })
      return full
    },

    /** `undefined` = the white-balance step hasn't been done or skipped yet. */
    async getWhiteBalance(photoId: string): Promise<WhiteBalance | undefined> {
      return (await db.photoSettings.get(photoId))?.whiteBalance
    },

    async setWhiteBalance(photoId: string, wb: WhiteBalance): Promise<void> {
      // Never write to the photo record itself (see PhotoSettings in db.ts).
      await db.transaction('rw', [db.projects, db.photos, db.photoSettings], async () => {
        const photo = await db.photos.get(photoId)
        if (!photo) return
        await db.photoSettings.put({ photoId, whiteBalance: wb })
        await touch(photo.projectId)
      })
    },

    async toggleFavorite(code: string): Promise<boolean> {
      return db.transaction('rw', db.favorites, async () => {
        if (await db.favorites.get(code)) {
          await db.favorites.delete(code)
          return false
        }
        await db.favorites.put({ code, addedAt: Date.now() })
        return true
      })
    },

    /** Newest first. */
    listFavorites(): Promise<string[]> {
      return db.favorites.orderBy('addedAt').reverse().toArray().then((r) => r.map((f) => f.code))
    },

    /** Record that a colour was used; keeps the newest MAX_RECENTS. */
    async addRecent(code: string): Promise<void> {
      await db.transaction('rw', db.recents, async () => {
        await db.recents.put({ code, usedAt: Date.now() })
        const extra = (await db.recents.count()) - MAX_RECENTS
        if (extra > 0) await db.recents.orderBy('usedAt').limit(extra).delete()
      })
    },

    /** Newest first. */
    listRecents(): Promise<string[]> {
      return db.recents.orderBy('usedAt').reverse().toArray().then((r) => r.map((f) => f.code))
    },

    clearRecents(): Promise<void> {
      return db.recents.clear()
    },

    /** Surfaces in paint order. Creates Walls/Trim/Ceiling/Doors the first time. */
    async ensureSurfaces(projectId: string): Promise<Surface[]> {
      return db.transaction('rw', db.surfaces, async () => {
        const existing = await db.surfaces.where('projectId').equals(projectId).toArray()
        if (existing.length) return existing.sort((a, b) => a.order - b.order)
        const now = Date.now()
        const created = DEFAULT_SURFACES.map((d, i): Surface => ({ id: newId(), projectId, ...d, hidden: false, order: i, createdAt: now }))
        await db.surfaces.bulkAdd(created)
        return created
      })
    },

    async listSurfaces(projectId: string): Promise<Surface[]> {
      const list = await db.surfaces.where('projectId').equals(projectId).toArray()
      return list.sort((a, b) => a.order - b.order)
    },

    async addSurface(projectId: string, name: string): Promise<Surface> {
      return db.transaction('rw', db.projects, db.surfaces, async () => {
        const list = await db.surfaces.where('projectId').equals(projectId).toArray()
        const order = list.reduce((m, s) => Math.max(m, s.order), -1) + 1
        const surface: Surface = {
          id: newId(), projectId, name: name.trim() || 'New surface', kind: 'custom',
          sheen: 'eggshell', hidden: false, order, createdAt: Date.now(),
        }
        await db.surfaces.add(surface)
        await touch(projectId)
        return surface
      })
    },

    async updateSurface(id: string, patch: Partial<Pick<Surface, 'name' | 'colorCode' | 'sheen' | 'hidden'>>): Promise<void> {
      await db.transaction('rw', db.projects, db.surfaces, async () => {
        const s = await db.surfaces.get(id)
        if (!s) return
        const next = { ...patch }
        if (next.name !== undefined) next.name = next.name.trim() || s.name
        await db.surfaces.update(id, next)
        await touch(s.projectId)
      })
    },

    /** Deletes the surface and its painted areas in every photo of the room. */
    /** Set several surfaces' colours at once (applying a palette). */
    async setSurfaceColors(updates: { id: string; colorCode?: string }[]): Promise<void> {
      await db.transaction('rw', db.projects, db.surfaces, async () => {
        let projectId: string | undefined
        for (const u of updates) {
          const s = await db.surfaces.get(u.id)
          if (!s) continue
          projectId = s.projectId
          await db.surfaces.update(u.id, { colorCode: u.colorCode })
        }
        if (projectId) await touch(projectId)
      })
    },

    async deleteSurface(id: string): Promise<void> {
      await db.transaction('rw', db.projects, db.surfaces, db.masks, async () => {
        const s = await db.surfaces.get(id)
        if (!s) return
        await db.masks.where('surfaceId').equals(id).delete()
        await db.surfaces.delete(id)
        await touch(s.projectId)
      })
    },

    async loadMasks(photoId: string): Promise<Map<string, Mask>> {
      const rows = await db.masks.where('photoId').equals(photoId).toArray()
      return new Map(rows.map((r) => [r.surfaceId, decodeMask(r.rle, r.width, r.height)]))
    },

    /** Save (or, if empty, remove) one surface's area in one photo. */
    async saveMask(photoId: string, surfaceId: string, mask: Mask): Promise<void> {
      const empty = isMaskEmpty(mask)
      const rle = empty ? null : encodeMask(mask)
      await db.transaction('rw', db.photos, db.surfaces, db.masks, async () => {
        // A late save for a photo or surface deleted meanwhile must not leave a stray mask behind.
        if (empty || !(await db.photos.where('id').equals(photoId).count()) || !(await db.surfaces.get(surfaceId))) {
          await db.masks.delete([photoId, surfaceId])
          return
        }
        await db.masks.put({ photoId, surfaceId, width: mask.width, height: mask.height, rle: rle!, updatedAt: Date.now() })
      })
    },

    getDetection(photoId: string): Promise<Detection | undefined> {
      return db.detections.get(photoId)
    },

    /** Store detected regions (masks are run-length encoded, a few KB each). */
    async saveDetection(photoId: string, d: {
      width: number; height: number; regions: { kind: Detection['regions'][number]['kind']; area: number; mask: Uint8Array }[]; trim: Detection['trim']
      pieces?: { width: number; height: number; data: Int32Array }
    }): Promise<void> {
      await db.transaction('rw', db.photos, db.detections, async () => {
        if (!(await db.photos.where('id').equals(photoId).count())) return
        await db.detections.put({
          photoId, width: d.width, height: d.height, status: 'suggested', trim: d.trim, createdAt: Date.now(), version: DETECTION_VERSION,
          regions: d.regions.map((r) => ({ kind: r.kind, area: r.area, rle: encodeMask({ width: d.width, height: d.height, data: r.mask }) })),
          pieces: d.pieces ? { width: d.pieces.width, height: d.pieces.height, rle: encodeLabels(d.pieces.data) } : undefined,
        })
      })
    },

    /** Replace a detection's regions (after a piece was renamed with tap-to-fix). */
    async updateDetectionRegions(photoId: string, width: number, height: number, regions: { kind: Detection['regions'][number]['kind']; area: number; mask: Uint8Array }[]): Promise<void> {
      await db.detections.update(photoId, {
        regions: regions.map((r) => ({ kind: r.kind, area: r.area, rle: encodeMask({ width, height, data: r.mask }) })),
      })
    },

    async setDetectionStatus(photoId: string, status: Detection['status']): Promise<void> {
      await db.detections.update(photoId, { status })
    },

    /** The room's fixed elements (including ones the person removed, marked hidden), oldest first. */
    async listFixed(projectId: string): Promise<FixedElement[]> {
      const list = await db.fixed.where('projectId').equals(projectId).toArray()
      return list.sort((a, b) => a.createdAt - b.createdAt)
    },

    async addFixed(f: Omit<FixedElement, 'id' | 'createdAt'>): Promise<FixedElement> {
      const full: FixedElement = { ...f, id: newId(), createdAt: Date.now() }
      await db.fixed.add(full)
      return full
    },

    async updateFixed(id: string, patch: Partial<Pick<FixedElement, 'label' | 'colors' | 'hidden'>>): Promise<void> {
      await db.fixed.update(id, patch)
    },

    /** Remove an element. Detected ones are only hidden, so detection doesn't add them back. */
    async removeFixed(id: string): Promise<void> {
      const f = await db.fixed.get(id)
      if (!f) return
      if (f.source === 'detected') await db.fixed.update(id, { hidden: true })
      else await db.fixed.delete(id)
    },

    // ----- saved schemes ------------------------------------------------

    /** Oldest first. */
    async listSchemes(projectId: string): Promise<Scheme[]> {
      const list = await db.schemes.where('projectId').equals(projectId).toArray()
      return list.sort((a, b) => a.createdAt - b.createdAt)
    },

    /** Save the room's current colours and sheens as a new scheme. */
    async saveScheme(projectId: string, name: string): Promise<Scheme> {
      return db.transaction('rw', db.projects, db.surfaces, db.schemes, async () => {
        const surfaces = (await db.surfaces.where('projectId').equals(projectId).toArray()).sort((a, b) => a.order - b.order)
        const count = await db.schemes.where('projectId').equals(projectId).count()
        const now = Date.now()
        const scheme: Scheme = {
          id: newId(), projectId, name: name.trim() || `Scheme ${count + 1}`,
          entries: surfaces.map((s) => schemeEntry(s)), createdAt: now, updatedAt: now,
        }
        scheme.palette = schemePalette(scheme)
        await db.schemes.add(scheme)
        await touch(projectId)
        return scheme
      })
    },

    /** Replace a scheme's colours with the room's current ones. */
    async updateSchemeFromRoom(id: string): Promise<void> {
      await db.transaction('rw', db.projects, db.surfaces, db.schemes, async () => {
        const scheme = await db.schemes.get(id)
        if (!scheme) return
        const surfaces = (await db.surfaces.where('projectId').equals(scheme.projectId).toArray()).sort((a, b) => a.order - b.order)
        const entries = surfaces.map((s) => schemeEntry(s))
        await db.schemes.update(id, { entries, palette: schemePalette({ entries }), updatedAt: Date.now() })
        await touch(scheme.projectId)
      })
    },

    async renameScheme(id: string, name: string): Promise<void> {
      const trimmed = name.trim()
      if (!trimmed) return
      await db.schemes.update(id, { name: trimmed, updatedAt: Date.now() })
    },

    async duplicateScheme(id: string): Promise<Scheme | undefined> {
      return db.transaction('rw', db.projects, db.schemes, async () => {
        const s = await db.schemes.get(id)
        if (!s) return undefined
        const now = Date.now()
        const copy: Scheme = { ...s, id: newId(), name: `${s.name} copy`, entries: s.entries.map((e) => ({ ...e })), createdAt: now, updatedAt: now }
        await db.schemes.add(copy)
        await touch(s.projectId)
        return copy
      })
    },

    /** Change one surface's sheen in a saved scheme (from the shopping list). */
    async setSchemeSheen(id: string, surfaceId: string, sheen: Sheen): Promise<void> {
      await this.editSchemeEntry(id, surfaceId, { sheen }, false)
    },

    /**
     * Change one surface's colour or sheen in a saved scheme. The palette keeps
     * every colour it had. With `onRoom`, the room's surface changes too (used
     * while the scheme is on the photo, so the edit shows straight away).
     */
    async editSchemeEntry(id: string, surfaceId: string, patch: { colorCode?: string | null; sheen?: Sheen }, onRoom: boolean): Promise<void> {
      await db.transaction('rw', db.projects, db.surfaces, db.schemes, async () => {
        const s = await db.schemes.get(id)
        if (!s) return
        const palette = schemePalette(s)
        const apply = (e: SchemeEntry): SchemeEntry => ({
          ...e,
          ...(patch.colorCode !== undefined ? { colorCode: patch.colorCode ?? undefined } : {}),
          ...(patch.sheen ? { sheen: patch.sheen } : {}),
        })
        let entries = s.entries.map((e) => (e.surfaceId === surfaceId ? apply(e) : e))
        if (!entries.some((e) => e.surfaceId === surfaceId)) {
          const surface = await db.surfaces.get(surfaceId)
          if (surface) entries = [...entries, apply(schemeEntry({ ...surface, colorCode: undefined }))]
        }
        if (patch.colorCode && !palette.includes(patch.colorCode)) palette.push(patch.colorCode)
        await db.schemes.update(id, { entries, palette, updatedAt: Date.now() })
        if (onRoom) {
          const surfacePatch: Partial<Surface> = {}
          if (patch.colorCode !== undefined) surfacePatch.colorCode = patch.colorCode ?? undefined
          if (patch.sheen) surfacePatch.sheen = patch.sheen
          await db.surfaces.update(surfaceId, surfacePatch)
          await touch(s.projectId)
        }
      })
    },

    async deleteScheme(id: string): Promise<void> {
      await db.schemes.delete(id)
    },

    /**
     * Put a scheme's colours and sheens on the room's surfaces. Surfaces the
     * scheme doesn't mention (added after it was saved) are left unpainted.
     */
    async applyScheme(id: string): Promise<void> {
      await db.transaction('rw', db.projects, db.surfaces, db.schemes, async () => {
        const scheme = await db.schemes.get(id)
        if (!scheme) return
        const byId = new Map(scheme.entries.map((e) => [e.surfaceId, e]))
        const surfaces = await db.surfaces.where('projectId').equals(scheme.projectId).toArray()
        for (const s of surfaces) {
          const e = byId.get(s.id)
          await db.surfaces.update(s.id, { colorCode: e?.colorCode, sheen: e?.sheen ?? s.sheen })
        }
        await touch(scheme.projectId)
      })
    },

    // ----- room measurements -------------------------------------------

    async getRoomSize(projectId: string): Promise<RoomSizeRecord> {
      const saved = await db.roomSizes.get(projectId)
      return { ...DEFAULT_ROOM, projectId, measured: false, ...saved, custom: { ...(saved?.custom ?? {}) } }
    },

    async saveRoomSize(projectId: string, size: Partial<RoomSize>): Promise<void> {
      await db.transaction('rw', db.roomSizes, async () => {
        const prev = await db.roomSizes.get(projectId)
        await db.roomSizes.put({ ...DEFAULT_ROOM, ...prev, ...size, projectId, measured: true })
      })
    },

    // ----- final room view --------------------------------------------

    async getRoomView(projectId: string): Promise<RoomView> {
      return (await db.roomViews.get(projectId)) ?? { projectId, straighten: true, matchLight: true }
    },

    async setRoomView(projectId: string, patch: Partial<Omit<RoomView, 'projectId'>>): Promise<void> {
      await db.transaction('rw', db.roomViews, async () => {
        const prev = (await db.roomViews.get(projectId)) ?? { projectId, straighten: true, matchLight: true }
        await db.roomViews.put({ ...prev, ...patch, projectId })
      })
    },

    listPhotoViews(photoIds: string[]): Promise<PhotoView[]> {
      return db.photoViews.where('photoId').anyOf(photoIds).toArray()
    },

    /** Update a photo's view settings (`manual: undefined` goes back to automatic). */
    async setPhotoView(photoId: string, patch: Partial<Omit<PhotoView, 'photoId'>>): Promise<void> {
      await db.transaction('rw', db.photos, db.photoViews, async () => {
        if (!(await db.photos.where('id').equals(photoId).count())) return
        const prev = (await db.photoViews.get(photoId)) ?? { photoId }
        await db.photoViews.put({ ...prev, ...patch, photoId })
      })
    },

    getCleanup(photoId: string): Promise<Cleanup | undefined> {
      return db.cleanups.get(photoId)
    },

    /** Add one clutter removal on top of the earlier ones. */
    async addCleanupPatch(photoId: string, width: number, height: number, patch: Omit<CleanupPatch, 'id' | 'createdAt'>): Promise<void> {
      await db.transaction('rw', [db.projects, db.photos, db.cleanups], async () => {
        const photo = await db.photos.get(photoId)
        if (!photo) return
        const prev = await db.cleanups.get(photoId)
        const patches = prev && prev.width === width && prev.height === height ? prev.patches : []
        await db.cleanups.put({ photoId, width, height, patches: [...patches, { ...patch, id: newId(), createdAt: Date.now() }], updatedAt: Date.now() })
        await touch(photo.projectId)
      })
    },

    /** Undo the most recent removal. */
    async undoCleanupPatch(photoId: string): Promise<void> {
      await db.transaction('rw', [db.projects, db.photos, db.cleanups], async () => {
        const prev = await db.cleanups.get(photoId)
        if (!prev) return
        const patches = prev.patches.slice(0, -1)
        if (patches.length) await db.cleanups.put({ ...prev, patches, updatedAt: Date.now() })
        else await db.cleanups.delete(photoId)
        const photo = await db.photos.get(photoId)
        if (photo) await touch(photo.projectId)
      })
    },

    /** Put the photo back as it was taken. */
    async clearCleanup(photoId: string): Promise<void> {
      await db.transaction('rw', [db.projects, db.photos, db.cleanups], async () => {
        await db.cleanups.delete(photoId)
        const photo = await db.photos.get(photoId)
        if (photo) await touch(photo.projectId)
      })
    },

    async deletePhoto(photoId: string): Promise<void> {
      await db.transaction('rw', [db.projects, db.photos, db.photoSettings, db.masks, db.detections, db.cleanups, db.photoViews], async () => {
        const photo = await db.photos.get(photoId)
        if (!photo) return
        await db.photoViews.delete(photoId)
        await db.photoSettings.delete(photoId)
        await db.cleanups.delete(photoId)
        await db.detections.delete(photoId)
        await db.masks.where('photoId').equals(photoId).delete()
        await db.photos.delete(photoId)
        // Don't keep showing a deleted photo on the room's card.
        const project = await db.projects.get(photo.projectId)
        if (project?.coverPhotoId === photoId) await db.projects.update(photo.projectId, { cover: undefined, coverColors: undefined, coverPhotoId: undefined })
        await touch(photo.projectId)
      })
    },
  }
}

/** The colours in a scheme's palette, in order, without repeats. */
export function schemePalette(s: Pick<Scheme, 'entries' | 'palette'>): string[] {
  const out: string[] = []
  for (const c of [...(s.palette ?? []), ...s.entries.map((e) => e.colorCode)]) if (c && !out.includes(c)) out.push(c)
  return out
}

function schemeEntry(s: Surface): SchemeEntry {
  return { surfaceId: s.id, name: s.name, colorCode: s.colorCode, sheen: s.sheen }
}

/** Whether the room's surfaces currently show exactly this scheme. */
export function schemeMatches(scheme: Scheme, surfaces: Surface[]): boolean {
  const byId = new Map(scheme.entries.map((e) => [e.surfaceId, e]))
  return surfaces.every((s) => {
    const e = byId.get(s.id)
    return e ? e.colorCode === s.colorCode && (!s.colorCode || e.sheen === s.sheen) : !s.colorCode
  })
}

export const repo = makeRepo(defaultDb)
export type Repo = ReturnType<typeof makeRepo>
