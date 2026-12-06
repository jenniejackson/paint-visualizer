/**
 * Local storage in IndexedDB (via Dexie). Nothing leaves the device.
 *
 * A project is one room; it holds several photos (e.g. one per wall plus a
 * panorama). Later milestones add surfaces, masks and schemes per project.
 */
import Dexie, { type EntityTable, type Table } from 'dexie'
import type { Gains } from '../color/whiteBalance'
import type { PhotoKind } from '../photo/sizing'
import type { Sheen } from '../color/recolor'
import type { RegionKind } from '../ml/regions'
import type { TrimResult } from '../ml/analyze'

export interface Project {
  id: string
  name: string
  createdAt: number
  updatedAt: number
}

export type WhiteBalance =
  | { mode: 'none' }
  | { mode: 'sample' | 'auto'; gains: Gains; enabled: boolean; samplePoint?: { x: number; y: number } }

export interface Photo {
  id: string
  projectId: string
  name: string
  kind: PhotoKind
  /** The file exactly as uploaded (kept, never modified). */
  original: Blob
  /** Downscaled, upright JPEG that all processing uses. */
  working: Blob
  /**
   * Optional edited version of `working` with the same size (e.g. clutter
   * removed by a future inpainting step). When present, everything downstream
   * (white balance, masks, recolouring) uses it instead of `working`.
   */
  edited?: Blob
  thumb: Blob
  width: number
  height: number
  originalWidth: number
  originalHeight: number
  /**
   * Legacy (v1 only): white balance now lives in `photoSettings`. Copied there
   * by the v2 upgrade; never written any more.
   */
  whiteBalance?: WhiteBalance
  createdAt: number
}

/**
 * Editable per-photo settings, kept apart from the photo's image Blobs.
 *
 * Photo records are WRITE-ONCE: never `update`/`put` a photo after adding it.
 * Safari corrupts Blobs that are read from IndexedDB and saved again
 * (WebKit bug 235687: "WebKitBlobResource error 1"), and any update of a
 * record rewrites every field, Blobs included. Anything that changes after
 * upload goes in this table (or another Blob-free table) instead.
 */
export interface PhotoSettings {
  photoId: string
  /** `undefined` until the user has done (or skipped) the white-balance step. */
  whiteBalance?: WhiteBalance
}

/** A favourite Behr colour (shared by all rooms). */
export interface FavoriteColor {
  code: string
  addedAt: number
}

/** A recently used Behr colour (shared by all rooms). */
export interface RecentColor {
  code: string
  usedAt: number
}

export type SurfaceKind = 'walls' | 'trim' | 'ceiling' | 'door' | 'custom'

/**
 * Something to paint in a room (Walls, Trim, a custom "Accent wall"...).
 * Its colour and sheen apply to every photo of the room; the area it covers
 * is a separate mask per photo (`SurfaceMask`).
 */
export interface Surface {
  id: string
  projectId: string
  name: string
  kind: SurfaceKind
  /** Behr colour code, or undefined until one is chosen. */
  colorCode?: string
  sheen: Sheen
  hidden: boolean
  /** Paint order: higher is drawn on top where areas overlap. */
  order: number
  createdAt: number
}

/**
 * The area a surface covers in one photo, one byte per working-copy pixel,
 * run-length encoded (see src/mask/rle.ts). Stored as a Uint8Array, never a
 * Blob, so it can be rewritten safely on Safari.
 */
export interface SurfaceMask {
  photoId: string
  surfaceId: string
  width: number
  height: number
  rle: Uint8Array
  updatedAt: number
}

/**
 * Surfaces suggested by automatic detection for one photo (see src/ml/).
 * Kept after they're used, so they can be reviewed again and so later steps
 * (e.g. colour harmony) can find the floor and furniture.
 */
export interface Detection {
  photoId: string
  width: number
  height: number
  /** `suggested` until the person uses or dismisses them. */
  status: 'suggested' | 'applied' | 'dismissed'
  regions: { kind: RegionKind; area: number; rle: Uint8Array }[]
  trim: TrimResult
  createdAt: number
  /** Detection method version (see DETECTION_VERSION); missing = 1. */
  version?: number
  /**
   * The outlined pieces the regions were built from (ids, -1 = none) at a
   * medium size, run-length encoded (encodeLabels). Lets a wrongly named piece
   * be fixed with one tap. Missing for older detections.
   */
  pieces?: { width: number; height: number; rle: Uint8Array }
}

export class PaintDB extends Dexie {
  projects!: EntityTable<Project, 'id'>
  photos!: EntityTable<Photo, 'id'>
  photoSettings!: EntityTable<PhotoSettings, 'photoId'>
  favorites!: EntityTable<FavoriteColor, 'code'>
  recents!: EntityTable<RecentColor, 'code'>
  surfaces!: EntityTable<Surface, 'id'>
  masks!: Table<SurfaceMask, [string, string]>
  detections!: EntityTable<Detection, 'photoId'>

  constructor(name = 'paint-visualizer') {
    super(name)
    this.version(1).stores({
      projects: 'id, updatedAt',
      photos: 'id, projectId, [projectId+createdAt]',
    })
    // v2: move editable settings out of photo records (see PhotoSettings).
    // The upgrade only *reads* photos, so their Blobs are never re-saved.
    this.version(2)
      .stores({ photoSettings: 'photoId' })
      .upgrade(async (tx) => {
        const settings: PhotoSettings[] = []
        await tx.table<Photo>('photos').each((p) => {
          if (p.whiteBalance) settings.push({ photoId: p.id, whiteBalance: p.whiteBalance })
        })
        if (settings.length) await tx.table<PhotoSettings>('photoSettings').bulkPut(settings)
      })
    // v3: favourite and recent Behr colours (shared by all rooms).
    this.version(3).stores({
      favorites: 'code, addedAt',
      recents: 'code, usedAt',
    })
    // v4: paint surfaces per room and their masks per photo.
    this.version(4).stores({
      surfaces: 'id, projectId',
      masks: '[photoId+surfaceId], photoId, surfaceId',
    })
    // v5: automatically detected surfaces per photo.
    this.version(5).stores({ detections: 'photoId' })
  }
}

export const db = new PaintDB()
