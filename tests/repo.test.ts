import { beforeEach, describe, expect, it } from 'vitest'
import { PaintDB } from '../src/projects/db'
import { MAX_RECENTS, makeRepo } from '../src/projects/repo'

let db: PaintDB
let repo: ReturnType<typeof makeRepo>

beforeEach(async () => {
  db = new PaintDB(`test-${Math.random()}`)
  repo = makeRepo(db)
})

const photoInput = (projectId: string) => ({
  projectId, name: 'wall', kind: 'photo' as const,
  original: new Blob(['o']), working: new Blob(['w']), thumb: new Blob(['t']),
  width: 2048, height: 1536, originalWidth: 4032, originalHeight: 3024,
})

describe('project storage', () => {
  it('creates, renames and lists projects newest first', async () => {
    const a = await repo.createProject('  Living room ')
    expect(a.name).toBe('Living room')
    await new Promise((r) => setTimeout(r, 5))
    const b = await repo.createProject('')
    expect(b.name).toBe('Untitled room')
    expect((await repo.listProjects()).map((p) => p.id)).toEqual([b.id, a.id])
    await new Promise((r) => setTimeout(r, 5))
    await repo.renameProject(a.id, 'Den')
    const list = await repo.listProjects()
    expect(list[0]).toMatchObject({ id: a.id, name: 'Den' })
  })

  it('adds photos, saves white balance and bumps updatedAt', async () => {
    const p = await repo.createProject('Kitchen')
    const photo = await repo.addPhoto(photoInput(p.id))
    expect(photo.whiteBalance).toBeUndefined()
    await repo.setWhiteBalance(photo.id, { mode: 'sample', gains: [1.1, 1, 0.9], enabled: true })
    const saved = await db.photos.get(photo.id)
    expect(saved?.whiteBalance).toEqual({ mode: 'sample', gains: [1.1, 1, 0.9], enabled: true })
    expect((await db.projects.get(p.id))!.updatedAt).toBeGreaterThanOrEqual(p.updatedAt)
    expect(await repo.listPhotos(p.id)).toHaveLength(1)
  })

  it('deleting a project removes its photos only', async () => {
    const p = await repo.createProject('A')
    const q = await repo.createProject('B')
    await repo.addPhoto(photoInput(p.id))
    await repo.addPhoto(photoInput(q.id))
    await repo.deleteProject(p.id)
    expect(await db.projects.get(p.id)).toBeUndefined()
    expect(await repo.listPhotos(p.id)).toHaveLength(0)
    expect(await repo.listPhotos(q.id)).toHaveLength(1)
  })
})

describe('favourite and recent colours', () => {
  it('toggles favourites, newest first', async () => {
    expect(await repo.toggleFavorite('PPU18-10')).toBe(true)
    await new Promise((r) => setTimeout(r, 2))
    await repo.toggleFavorite('12')
    expect(await repo.listFavorites()).toEqual(['12', 'PPU18-10'])
    expect(await repo.toggleFavorite('PPU18-10')).toBe(false)
    expect(await repo.listFavorites()).toEqual(['12'])
  })

  it('keeps recents unique, newest first, capped', async () => {
    for (let i = 0; i < MAX_RECENTS + 5; i++) {
      await repo.addRecent(`C${i}`)
      await new Promise((r) => setTimeout(r, 1))
    }
    await repo.addRecent('C10')
    const list = await repo.listRecents()
    expect(list.length).toBe(MAX_RECENTS)
    expect(list[0]).toBe('C10')
    expect(new Set(list).size).toBe(list.length)
    expect(list).not.toContain('C0')
  })
})
