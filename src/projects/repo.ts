/** Project and photo operations. All writes bump the project's `updatedAt` (autosave). */
import { db as defaultDb, type PaintDB, type Photo, type Project, type WhiteBalance } from './db'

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
      await db.transaction('rw', [db.projects, db.photos, db.photoSettings], async () => {
        const photoIds = await db.photos.where('projectId').equals(id).primaryKeys()
        await db.photoSettings.bulkDelete(photoIds)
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

    async deletePhoto(photoId: string): Promise<void> {
      await db.transaction('rw', [db.projects, db.photos, db.photoSettings], async () => {
        const photo = await db.photos.get(photoId)
        if (!photo) return
        await db.photoSettings.delete(photoId)
        await db.photos.delete(photoId)
        await touch(photo.projectId)
      })
    },
  }
}

export const repo = makeRepo(defaultDb)
export type Repo = ReturnType<typeof makeRepo>
