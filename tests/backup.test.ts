// @vitest-environment node
// Node's Blob survives IndexedDB storage like a browser's does (jsdom's doesn't).
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { PaintDB } from '../src/projects/db'
import { makeRepo } from '../src/projects/repo'
import { backupFileName, exportRoom, importRoom } from '../src/projects/backup'

let src: PaintDB
let dst: PaintDB

beforeEach(() => {
  src = new PaintDB(`backup-src-${Math.random()}`)
  dst = new PaintDB(`backup-dst-${Math.random()}`)
})

const text = (b: Blob) => b.text()

async function makeRoom() {
  const repo = makeRepo(src)
  const p = await repo.createProject('Living room')
  const photo = await repo.addPhoto({
    projectId: p.id, name: 'north wall', kind: 'photo',
    original: new Blob(['original-bytes'], { type: 'image/jpeg' }), working: new Blob(['working'], { type: 'image/png' }), thumb: new Blob(['thumb']),
    width: 4, height: 2, originalWidth: 8, originalHeight: 4,
  })
  await repo.setWhiteBalance(photo.id, { mode: 'sample', gains: [1.1, 1, 0.9], enabled: true })
  const surfaces = await repo.ensureSurfaces(p.id)
  const walls = surfaces.find((s) => s.kind === 'walls')!
  await repo.updateSurface(walls.id, { colorCode: 'PPU18-06' })
  await repo.saveMask(photo.id, walls.id, { width: 4, height: 2, data: new Uint8Array([255, 255, 0, 0, 255, 0, 0, 128]) })
  const scheme = await repo.saveScheme(p.id, 'Calm')
  await repo.addFixed({ projectId: p.id, label: 'Floor', source: 'photo', photoId: photo.id, colors: [{ hex: '#8a6a4a', weight: 1 }], thumb: new Uint8Array([1, 2, 3]) })
  await repo.addCleanupPatch(photo.id, 4, 2, { x: 0, y: 0, width: 1, height: 1, png: new Uint8Array([9]), before: new Uint8Array([1, 2, 3, 4]), after: new Uint8Array([5, 6, 7, 8]), model: 'test' })
  await repo.toggleFavorite('PPU18-06')
  return { p, photo, walls, scheme }
}

describe('room backups', () => {
  it('round-trips a room into another browser with new ids', async () => {
    const { p, photo, walls, scheme } = await makeRoom()
    const file = await exportRoom(src, p.id)
    const room = await importRoom(dst, file)

    expect(room.name).toBe('Living room')
    expect(room.id).not.toBe(p.id)
    const photos = await dst.photos.where('projectId').equals(room.id).toArray()
    expect(photos).toHaveLength(1)
    expect(photos[0].id).not.toBe(photo.id)
    expect(photos[0].name).toBe('north wall')
    expect(photos[0].original.type).toBe('image/jpeg')
    expect(await text(photos[0].original)).toBe('original-bytes')

    const repo = makeRepo(dst)
    expect(await repo.getWhiteBalance(photos[0].id)).toMatchObject({ mode: 'sample', enabled: true })
    const surfaces = await repo.listSurfaces(room.id)
    const newWalls = surfaces.find((s) => s.kind === 'walls')!
    expect(newWalls.id).not.toBe(walls.id)
    expect(newWalls.colorCode).toBe('PPU18-06')
    const masks = await repo.loadMasks(photos[0].id)
    expect(Array.from(masks.get(newWalls.id)!.data)).toEqual([255, 255, 0, 0, 255, 0, 0, 128])

    const schemes = await repo.listSchemes(room.id)
    expect(schemes).toHaveLength(1)
    expect(schemes[0].id).not.toBe(scheme.id)
    expect(schemes[0].entries.find((e) => e.name === 'Walls')!.surfaceId).toBe(newWalls.id)

    const fixed = await repo.listFixed(room.id)
    expect(fixed[0].photoId).toBe(photos[0].id)
    expect(fixed[0].thumb).toBeInstanceOf(Uint8Array)
    expect(Array.from(fixed[0].thumb!)).toEqual([1, 2, 3])

    const cleanup = await repo.getCleanup(photos[0].id)
    expect(Array.from(cleanup!.patches[0].after)).toEqual([5, 6, 7, 8])
    expect(await repo.listFavorites()).toEqual(['PPU18-06'])
  })

  it('imports the same backup twice as two separate rooms', async () => {
    const { p } = await makeRoom()
    const file = await exportRoom(src, p.id)
    const a = await importRoom(src, file)
    const b = await importRoom(src, file)
    expect(new Set([p.id, a.id, b.id]).size).toBe(3)
    expect(await src.projects.count()).toBe(3)
    expect(await src.photos.count()).toBe(3)
    expect(await src.favorites.count()).toBe(1)
    // Deleting a copy leaves the original alone.
    await makeRepo(src).deleteProject(a.id)
    expect(await makeRepo(src).listSurfaces(p.id)).toHaveLength(4)
  })

  it('rejects files that are not backups', async () => {
    await expect(importRoom(dst, new Blob(['hello, this is not a backup file']))).rejects.toThrow(/isn't a Paint Visualizer room backup/)
    await expect(importRoom(dst, new Blob(['x']))).rejects.toThrow(/isn't/)
  })

  it('rejects a cut-off backup', async () => {
    const { p } = await makeRoom()
    const file = await exportRoom(src, p.id)
    await expect(importRoom(dst, file.slice(0, file.size - 5))).rejects.toThrow(/incomplete/)
    expect(await dst.projects.count()).toBe(0)
  })

  it('names the file after the room', () => {
    expect(backupFileName('Kids: room 2/3')).toBe('Kids room 23.paintroom')
    expect(backupFileName('  ')).toBe('Room.paintroom')
  })
})
