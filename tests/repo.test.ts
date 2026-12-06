import { beforeEach, describe, expect, it } from 'vitest'
import Dexie from 'dexie'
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
    expect(await repo.getWhiteBalance(photo.id)).toBeUndefined()
    await repo.setWhiteBalance(photo.id, { mode: 'sample', gains: [1.1, 1, 0.9], enabled: true })
    expect(await repo.getWhiteBalance(photo.id)).toEqual({ mode: 'sample', gains: [1.1, 1, 0.9], enabled: true })
    expect((await db.projects.get(p.id))!.updatedAt).toBeGreaterThanOrEqual(p.updatedAt)
    expect(await repo.listPhotos(p.id)).toHaveLength(1)
  })

  it('never rewrites the photo record (Safari corrupts re-saved Blobs)', async () => {
    const p = await repo.createProject('Bath')
    const photo = await repo.addPhoto(photoInput(p.id))
    const writes: string[] = []
    db.photos.hook('updating', () => { writes.push('update') })
    db.photos.hook('creating', () => { writes.push('create') })
    await repo.setWhiteBalance(photo.id, { mode: 'auto', gains: [1, 1, 1], enabled: true })
    await repo.setWhiteBalance(photo.id, { mode: 'auto', gains: [1, 1, 1], enabled: false })
    await repo.setWhiteBalance(photo.id, { mode: 'none' })
    await repo.renameProject(p.id, 'Bathroom')
    expect(writes).toEqual([])
    expect((await db.photos.get(photo.id))?.whiteBalance).toBeUndefined()
  })

  it('deleting a photo or project removes its settings', async () => {
    const p = await repo.createProject('C')
    const a = await repo.addPhoto(photoInput(p.id))
    const b = await repo.addPhoto(photoInput(p.id))
    await repo.setWhiteBalance(a.id, { mode: 'none' })
    await repo.setWhiteBalance(b.id, { mode: 'none' })
    await repo.deletePhoto(a.id)
    expect(await db.photoSettings.get(a.id)).toBeUndefined()
    await repo.deleteProject(p.id)
    expect(await db.photoSettings.count()).toBe(0)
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

describe('upgrade from v1', () => {
  it('copies white balance into photoSettings without touching photo records', async () => {
    const name = `upgrade-${Math.random()}`
    const v1 = new Dexie(name)
    v1.version(1).stores({ projects: 'id, updatedAt', photos: 'id, projectId, [projectId+createdAt]' })
    await v1.table('photos').bulkAdd([
      { id: 'p1', projectId: 'x', createdAt: 1, whiteBalance: { mode: 'auto', gains: [1.2, 1, 0.8], enabled: true } },
      { id: 'p2', projectId: 'x', createdAt: 2 },
    ])
    v1.close()
    const v2 = new PaintDB(name)
    const r = makeRepo(v2)
    expect(await r.getWhiteBalance('p1')).toEqual({ mode: 'auto', gains: [1.2, 1, 0.8], enabled: true })
    expect(await r.getWhiteBalance('p2')).toBeUndefined()
    v2.close()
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

describe('surfaces and masks', () => {
  it('creates the default surfaces once, even when asked twice at the same time', async () => {
    const p = await repo.createProject('Den')
    const [a, b] = await Promise.all([repo.ensureSurfaces(p.id), repo.ensureSurfaces(p.id)])
    expect(a.map((s) => s.name)).toEqual(['Walls', 'Trim', 'Ceiling', 'Doors'])
    expect(b.map((s) => s.id)).toEqual(a.map((s) => s.id))
    expect(a.map((s) => s.sheen)).toEqual(['eggshell', 'semi-gloss', 'flat', 'semi-gloss'])
    const extra = await repo.addSurface(p.id, ' Accent wall ')
    expect(extra).toMatchObject({ name: 'Accent wall', order: 4, kind: 'custom' })
    await repo.updateSurface(extra.id, { colorCode: 'PPU18-06', sheen: 'satin', name: '  ' })
    expect(await db.surfaces.get(extra.id)).toMatchObject({ colorCode: 'PPU18-06', sheen: 'satin', name: 'Accent wall' })
  })

  it('saves masks per photo, removes empty ones and cascades deletes', async () => {
    const p = await repo.createProject('Den')
    const [walls, trim] = await repo.ensureSurfaces(p.id)
    const photo = await repo.addPhoto(photoInput(p.id))
    const m = { width: 4, height: 2, data: Uint8Array.from([0, 255, 255, 0, 0, 0, 128, 0]) }
    await repo.saveMask(photo.id, walls.id, m)
    await repo.saveMask(photo.id, trim.id, m)
    let loaded = await repo.loadMasks(photo.id)
    expect(loaded.get(walls.id)!.data).toEqual(m.data)
    await repo.saveMask(photo.id, trim.id, { width: 4, height: 2, data: new Uint8Array(8) })
    loaded = await repo.loadMasks(photo.id)
    expect([...loaded.keys()]).toEqual([walls.id])
    await repo.deleteSurface(walls.id)
    expect(await db.masks.count()).toBe(0)
    await repo.saveMask(photo.id, trim.id, m)
    await repo.deletePhoto(photo.id)
    expect(await db.masks.count()).toBe(0)
    await repo.saveMask('gone', trim.id, m)
    expect(await db.masks.count()).toBe(0)
    await repo.deleteProject(p.id)
    expect(await db.surfaces.count()).toBe(0)
  })
})

describe('saved schemes and room size', () => {
  it('saves, applies, duplicates, renames, updates and deletes schemes', async () => {
    const { schemeMatches } = await import('../src/projects/repo')
    const p = await repo.createProject('Den')
    const [walls, trim] = await repo.ensureSurfaces(p.id)
    await repo.updateSurface(walls.id, { colorCode: 'PPU18-06' })
    await repo.updateSurface(trim.id, { colorCode: 'PR-W15' })
    const a = await repo.saveScheme(p.id, '  ')
    expect(a.name).toBe('Scheme 1')
    expect(a.entries.find((e) => e.surfaceId === walls.id)).toMatchObject({ name: 'Walls', colorCode: 'PPU18-06', sheen: 'eggshell' })

    // Change the room, then put the scheme back.
    await repo.updateSurface(walls.id, { colorCode: 'S350-1', sheen: 'satin' })
    const extra = await repo.addSurface(p.id, 'Accent wall')
    await repo.updateSurface(extra.id, { colorCode: 'M500-7' })
    expect(schemeMatches(a, await repo.listSurfaces(p.id))).toBe(false)
    await repo.applyScheme(a.id)
    const after = await repo.listSurfaces(p.id)
    expect(after.find((s) => s.id === walls.id)).toMatchObject({ colorCode: 'PPU18-06', sheen: 'eggshell' })
    expect(after.find((s) => s.id === extra.id)!.colorCode).toBeUndefined()
    expect(schemeMatches(a, after)).toBe(true)

    const copy = (await repo.duplicateScheme(a.id))!
    expect(copy.name).toBe('Scheme 1 copy')
    await repo.renameScheme(copy.id, 'Warm')
    await repo.updateSurface(walls.id, { colorCode: 'S350-1' })
    await repo.updateSchemeFromRoom(copy.id)
    await repo.setSchemeSheen(copy.id, trim.id, 'high-gloss')
    const list = await repo.listSchemes(p.id)
    expect(list.map((s) => s.name)).toEqual(['Scheme 1', 'Warm'])
    expect(list[1].entries.find((e) => e.surfaceId === walls.id)!.colorCode).toBe('S350-1')
    expect(list[1].entries.find((e) => e.surfaceId === trim.id)!.sheen).toBe('high-gloss')
    expect(list[0].entries.find((e) => e.surfaceId === walls.id)!.colorCode).toBe('PPU18-06')

    await repo.deleteScheme(a.id)
    expect((await repo.listSchemes(p.id)).map((s) => s.id)).toEqual([copy.id])
  })

  it('keeps room measurements and removes them with the room', async () => {
    const p = await repo.createProject('Den')
    expect(await repo.getRoomSize(p.id)).toMatchObject({ length: 12, measured: false })
    await repo.saveRoomSize(p.id, { length: 15, width: 11 })
    await repo.saveRoomSize(p.id, { height: 9 })
    expect(await repo.getRoomSize(p.id)).toMatchObject({ length: 15, width: 11, height: 9, measured: true, coats: 2 })
    await repo.saveScheme(p.id, 'A')
    await repo.deleteProject(p.id)
    expect(await db.roomSizes.count()).toBe(0)
    expect(await db.schemes.count()).toBe(0)
  })

  it('edits a saved scheme, keeping its palette colors to swap between', async () => {
    const { schemePalette } = await import('../src/projects/repo')
    const p = await repo.createProject('Den')
    const [walls, trim, , doors] = await repo.ensureSurfaces(p.id)
    await repo.updateSurface(walls.id, { colorCode: 'S350-1' })
    await repo.updateSurface(trim.id, { colorCode: 'PR-W15' })
    await repo.updateSurface(doors.id, { colorCode: 'M500-7' })
    const s = await repo.saveScheme(p.id, 'A')
    expect(schemePalette(s)).toEqual(['S350-1', 'PR-W15', 'M500-7'])
    // Swap: walls take the door color, doors the trim white. The old wall color stays in the palette.
    await repo.editSchemeEntry(s.id, walls.id, { colorCode: 'M500-7' }, true)
    await repo.editSchemeEntry(s.id, doors.id, { colorCode: 'PR-W15', sheen: 'satin' }, false)
    const after = (await db.schemes.get(s.id))!
    expect(after.entries.find((e) => e.surfaceId === walls.id)!.colorCode).toBe('M500-7')
    expect(after.entries.find((e) => e.surfaceId === doors.id)).toMatchObject({ colorCode: 'PR-W15', sheen: 'satin' })
    expect(schemePalette(after)).toEqual(['S350-1', 'PR-W15', 'M500-7'])
    expect((await db.surfaces.get(walls.id))!.colorCode).toBe('M500-7')
    expect((await db.surfaces.get(doors.id))!.colorCode).toBe('M500-7')
    await repo.editSchemeEntry(s.id, trim.id, { colorCode: null }, true)
    expect((await db.surfaces.get(trim.id))!.colorCode).toBeUndefined()
  })
})
